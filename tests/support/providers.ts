import { connection } from '../../packages/host/src/db';
import { lockMigration, migratePlugin } from '../../packages/host/src/migrations';

/** Seed a specific existing owner choice in disposable fixtures. Manager tests use the real request flow. */
export async function seedProviders(...ids: ('garmin' | 'apple-health' | 'coros' | 'igpsport')[]) {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !url.pathname.endsWith('_test')
  )
    throw new Error('Provider fixtures require a loopback test database.');
  await connection().begin(async (tx) => {
    await lockMigration(tx);
    for (const id of ids) {
      await migratePlugin(tx, process.cwd(), id);
      await tx`update host.plugin_activation set enabled=true,activated=true,target=true,phase='idle' where id=${id}`;
    }
  });
}
