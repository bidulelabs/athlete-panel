import { migrate } from '../packages/host/src/migrations';
import { closeDatabase, connection } from '../packages/host/src/db';
import {
  provisionApplicationRole,
  RoleProvisioningError,
  useAdministrativeDatabase,
} from '../packages/host/src/database-access';
useAdministrativeDatabase();
let phase = 'migration';
try {
  await migrate();
  phase = 'permissions';
  if (process.env.APP_DATABASE_PASSWORD)
    await provisionApplicationRole(connection(), process.env.APP_DATABASE_PASSWORD);
  console.log('Migrations verified and applied; configured application permissions refreshed.');
} catch (error) {
  if (phase === 'migration') {
    const failureDetail =
      error instanceof AggregateError
        ? error.errors.map((cause: Error) => cause.message).join('; ')
        : (error as Error).message;
    console.error(
      `Migration validation or SQL failed; its transaction was rolled back. Keep maintenance enabled and check the candidate migrations before retrying.\n${failureDetail}`,
    );
    process.exitCode = 1;
  } else {
    console.error(
      'Migrations committed, but runtime permission provisioning failed. Keep maintenance enabled and correct administrative access or role configuration before retrying this release.',
    );
    if (error instanceof RoleProvisioningError) console.error(error.message);
    process.exitCode = 2;
  }
} finally {
  await closeDatabase();
}
