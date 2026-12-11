import { z } from 'zod';
import type { Transaction } from './db';
import { digest, canonical } from './crypto';
import { assert } from './errors';
import { isPublicDemo } from './public-demo';

export const PUBLIC_DEMO_MAX_IDEMPOTENCY_ROWS = 100;

export async function storedResult(tx: Transaction, key: string): Promise<unknown> {
  const [stored] = await tx`select result from host.idempotency where key=${key}`;
  return stored?.result;
}

export async function idempotent<T>(
  tx: Transaction,
  key: string,
  payload: unknown,
  run: () => Promise<T>,
): Promise<T> {
  z.uuid().parse(key);
  const fingerprint = digest(canonical(payload));
  const [old] = await tx`select fingerprint,result from host.idempotency where key=${key}`;
  if (old) {
    assert(
      old.fingerprint === fingerprint,
      'idempotency_conflict',
      'This idempotency key was used for different content.',
      409,
    );
    return old.result as T;
  }
  const result = await run();
  await tx`insert into host.idempotency(key,fingerprint,result) values(${key},${fingerprint},${tx.json(result as never)})`;
  if (isPublicDemo()) {
    await tx`delete from host.idempotency where key in (
      select key from host.idempotency
      where key <> ${key}
      order by created_at desc, key desc
      offset ${PUBLIC_DEMO_MAX_IDEMPOTENCY_ROWS - 1}
    )`;
  }
  return result;
}
