import { cyclingPowerSummaryInputSchema } from '@athlete-panel/contracts';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { connection, type Transaction } from '../../packages/host/src/db';
import { addDays } from '../training/public/shared';
import {
  countCyclingRides,
  powerProfileFrom,
  readPowerCurves,
} from '../activity-records/public/server';
import { historicalProfile } from '../athlete/public/server';

/**
 * The power the section may read: the cycling rides of the chosen period, as mean-maximal
 * tables. Raw samples are never read here, and the fit belongs to Activity Records.
 *
 * The profile FTP goes in for the same reason pacing passes it: where the fit is refused,
 * `powerProfileFrom` stands the typed FTP in for critical power and marks the model
 * `profile-ftp`, and the section says so. Withholding it here instead would leave this
 * section saying there is nothing to show while a pacing plan for the same athlete, from the
 * same tables, shows targets. Nothing here writes the FTP back.
 */
async function powerProfileInRange(tx: Transaction, range: { from: string; to: string }) {
  const [curves, rideCount, athlete] = await Promise.all([
    readPowerCurves(tx, range),
    countCyclingRides(tx, range),
    historicalProfile(tx),
  ]);
  return powerProfileFrom({
    curves,
    rideCount,
    from: range.from,
    to: range.to,
    ftpWatts: athlete?.ftpWatts ?? null,
  });
}

async function summary(body: unknown) {
  const input = cyclingPowerSummaryInputSchema.parse(body);
  const range = { from: input.weekStart, to: addDays(input.weekStart, input.weeks * 7 - 1) };
  const profile = await connection().begin(
    'isolation level repeatable read read only',
    async (tx) => powerProfileInRange(tx, range),
  );
  return { profile };
}

export default { operations: { summary } } satisfies ServerPlugin;
