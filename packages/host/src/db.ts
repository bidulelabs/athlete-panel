import postgres, { type Sql, type TransactionSql } from 'postgres';
import { AppError } from './errors';

const globals = globalThis as unknown as { athletePanelSql?: Sql; pluginLeases?: Sql };
export function isIsolatedTestInstance(): boolean {
  const database = process.env.DATABASE_URL;
  if (process.env.ATHLETE_PANEL_E2E !== 'true' || !database || !URL.canParse(database))
    return false;
  const url = new URL(database);
  return (
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.pathname.endsWith('_test')
  );
}
export function connection(): Sql {
  if (!process.env.DATABASE_URL)
    throw new AppError('database_unconfigured', 'DATABASE_URL is required.', 503);
  return (globals.athletePanelSql ??= postgres(process.env.DATABASE_URL, {
    max: 8,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  }));
}
export type Transaction = TransactionSql;
/** A consistent snapshot for owner reads, including while imports or edits hold the write lock. */
export async function readSnapshot<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return (await connection().begin('isolation level repeatable read read only', fn)) as T;
}
/** READ COMMITTED, read-only work without the domain write lock. Callers validate their own consistency. */
export async function readTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return (await connection().begin('isolation level read committed read only', async (tx) => {
    const checkMaintenance = async () => {
      const rows = await tx`select value from host.settings where key='maintenance'`;
      if (rows[0]?.value === true)
        throw new AppError('maintenance', 'The instance is in maintenance mode.', 503);
    };
    await checkMaintenance();
    const result = await fn(tx);
    await checkMaintenance();
    return result;
  })) as T;
}
export async function transaction<T>(
  fn: (tx: Transaction) => Promise<T>,
  options: { allowMaintenance?: boolean } = {},
): Promise<T> {
  // Single owner: serialize domain writes and context freshness under one transaction lock.
  // This also covers imports and proposal application, including phantom insertions.
  return (await connection().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(736147001)`;
    const maintenance = await tx`select value from host.settings where key='maintenance'`;
    if (maintenance[0]?.value === true && !options.allowMaintenance)
      throw new AppError('maintenance', 'The instance is in maintenance mode.', 503);
    return fn(tx);
  })) as T;
}

// A lease may wrap a handler which itself needs a connection for domain transactions.
// Keep the pools separate so a burst of uploads cannot starve the inner transactions.
export function pluginLeases() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  return (globals.pluginLeases ??= postgres(process.env.DATABASE_URL, {
    max: 4,
    idle_timeout: 20,
    connect_timeout: 10,
  }));
}
export async function closeDatabase() {
  if (globals.pluginLeases) {
    await globals.pluginLeases.end();
    delete globals.pluginLeases;
  }
  if (globals.athletePanelSql) {
    await globals.athletePanelSql.end();
    delete globals.athletePanelSql;
  }
}
