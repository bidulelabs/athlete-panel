import { setTimeout as sleep } from 'node:timers/promises';
import { useAdministrativeDatabase } from '../packages/host/src/database-access';
import { closeDatabase } from '../packages/host/src/db';
import { advanceActivation, managerHeartbeat } from '../packages/host/src/plugin-manager';
import { pluginStatus } from '../packages/host/src/plugins';
import { checkSchema } from '../packages/host/src/schema';

useAdministrativeDatabase();
const role = process.env.APP_DATABASE_ROLE ?? 'athlete_panel_app';
const [command, id, ...rest] = process.argv.slice(2);
let stopping = false;
process.on('SIGINT', () => {
  stopping = true;
});
process.on('SIGTERM', () => {
  stopping = true;
});
try {
  if (command === 'run' && !id) {
    let nextHeartbeat = 0;
    while (!stopping) {
      try {
        if (Date.now() >= nextHeartbeat) {
          await managerHeartbeat();
          nextHeartbeat = Date.now() + 10000;
        }
        if (!(await advanceActivation(role))) await sleep(1000);
      } catch {
        console.error('Plugin manager unavailable. Check the database and installed release.');
        await sleep(5000);
      }
    }
  } else if (command === 'apply' && id && !rest.length) {
    await checkSchema();
    const status = async () => (await pluginStatus()).find((p) => p.id === id)?.managed;
    const state = await status();
    if (!state || state.phase === 'review') throw new Error();
    while (!stopping && (await advanceActivation(role, process.cwd(), id))) {
      /* advance to completion */
    }
    const phase = (await status())?.phase;
    console.log(`Plugin change: ${phase}`);
    if (phase !== 'idle') process.exitCode = 1;
  } else throw new Error();
} catch {
  console.error(
    'Use plugin-manager apply <id> for an owner-confirmed request on the installed release, or plugin-manager run for continuous processing.',
  );
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
