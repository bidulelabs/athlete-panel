import { randomToken } from '../packages/host/src/crypto';
import { bootstrapOwner, prepareOwnerSetup } from '../packages/host/src/auth';
import { closeDatabase } from '../packages/host/src/db';
import { useAdministrativeDatabase } from '../packages/host/src/database-access';
useAdministrativeDatabase();
const [action, flag, ...extra] = process.argv.slice(2);
const interactiveSetup = action === 'setup' && !flag && process.stdout.isTTY;
const setupFromPipe = action === 'setup' && flag === '--code-stdin';
const fromPassword = ['bootstrap', 'recover'].includes(action) && flag === '--password-stdin';
if (extra.length || (!interactiveSetup && !setupFromPipe && !fromPassword))
  throw new Error(
    'Use pnpm run owner setup in a private terminal, or bootstrap|recover --password-stdin with a protected input stream.',
  );
let secret = '';
try {
  if (interactiveSetup) secret = randomToken();
  else for await (const chunk of process.stdin) secret += chunk;
  if (action === 'setup') {
    await prepareOwnerSetup(secret.trimEnd());
    if (interactiveSetup)
      console.log(
        `One-time setup code: ${secret}\nUse it within 24 hours to create your password in the browser.`,
      );
  } else {
    await bootstrapOwner(secret.trimEnd(), action === 'recover');
    console.log(`Owner ${action} completed; existing sessions and grants revoked.`);
  }
} finally {
  // eslint-disable-next-line no-useless-assignment -- Drop the local credential reference on exit/retry.
  secret = '';
  await closeDatabase();
}
