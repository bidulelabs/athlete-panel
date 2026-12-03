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
  if (action === 'reset') {
    if (
      !publicDemo ||
      process.env.DEMO_DATABASE_RESET_CONFIRM !== 'reset-public-demo' ||
      !(name.includes('demo') || name.endsWith('_test'))
    ) {
      throw new Error(
        'Reset requires public demo mode, reset-public-demo confirmation, and a demo or *_test database.',
      );
    }
  } else if (
    !(publicDemo && name.includes('demo')) &&
    !(localTest && process.env.ATHLETE_PANEL_DEMO === 'true')
  ) {
    throw new Error(
      'Demo seeding requires an opted-in local *_test database or public demo database.',
    );
  }
  return { name, publicDemo: publicDemo && name.includes('demo') };
}

export async function verifyConnectedDatabase(sql: Sql | TransactionSql, expected: string) {
  const [row] = await sql`select current_database() as name`;
  if (row?.name !== expected)
    throw new Error('Connected database differs from the validated demo target.');
}
