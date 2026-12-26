import type { Sql, TransactionSql } from 'postgres';
import { isPublicDemo } from '../../packages/host/src/public-demo';

export function demoDatabaseTarget(action: 'seed' | 'reset') {
  const url = URL.parse(process.env.DATABASE_URL ?? '');
  // Refuse ambiguous paths and query options that can select another connection target.
  if (
    !url ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    !/^\/[^/]+$/.test(url.pathname) ||
    [...url.searchParams.keys()].some((key) =>
      ['host', 'hostaddr', 'port', 'database', 'dbname', 'path', 'options'].includes(
        key.toLowerCase(),
      ),
    )
  ) {
    throw new Error('A PostgreSQL URL with an explicit demo database name is required.');
  }
  const name = decodeURIComponent(url.pathname.slice(1));
  if (name.includes('/') || name.includes('\0')) throw new Error('Invalid database name.');
  const localTest = ['127.0.0.1', 'localhost'].includes(url.hostname) && name.endsWith('_test');
  const publicDemo = isPublicDemo();
  const dedicatedDemo = name === 'athlete_panel_demo';
  if (action === 'reset') {
    if (
      !publicDemo ||
      process.env.DEMO_DATABASE_RESET_CONFIRM !== 'reset-public-demo' ||
      !(dedicatedDemo || localTest)
    ) {
      throw new Error(
        'Reset requires public demo mode, reset-public-demo confirmation, and athlete_panel_demo or a local *_test database.',
      );
    }
  } else if (
    !(publicDemo && dedicatedDemo) &&
    !(localTest && process.env.ATHLETE_PANEL_DEMO === 'true')
  ) {
    throw new Error(
      'Demo seeding requires an opted-in local *_test database or public demo mode on athlete_panel_demo.',
    );
  }
  return { name, publicDemo };
}

/**
 * The target for a throwaway fixture: the seed gate, narrowed to the opted-in loopback `_test`
 * database. `demoDatabaseTarget` also answers for `athlete_panel_demo` on any host when public
 * demo mode is on, which is right for the demo seeder and wrong for a fixture — a fixture must
 * never be able to write to the public demo. Only the loopback branch names a `_test` database,
 * so requiring the suffix leaves that branch and nothing else.
 */
export function localTestDatabaseTarget() {
  const target = demoDatabaseTarget('seed');
  if (!target.name.endsWith('_test'))
    throw new Error('A fixture writes only to an opted-in local *_test database.');
  return target;
}

export async function verifyConnectedDatabase(sql: Sql | TransactionSql, expected: string) {
  const [row] = await sql`select current_database() as name`;
  if (row?.name !== expected)
    throw new Error('Connected database differs from the validated demo target.');
}
