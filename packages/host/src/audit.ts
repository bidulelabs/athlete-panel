import { randomUUID } from 'node:crypto';
import type { EntityChange } from '@athlete-panel/contracts';
import type { Transaction } from './db';
import { isPublicDemo } from './public-demo';

export const PUBLIC_DEMO_MAX_AUDIT_ROWS = 100;

export async function audit(
  tx: Transaction,
  changes: EntityChange[],
  summary: string,
  actor = 'owner',
) {
  const id = randomUUID();
  await tx`insert into host.changes(id,summary,changes,actor) values(${id},${summary},${tx.json(changes as never)},${actor})`;
  if (isPublicDemo()) {
    await tx`delete from host.changes where id in (
      select id from host.changes
      where id <> ${id}
      order by created_at desc, id desc
      offset ${PUBLIC_DEMO_MAX_AUDIT_ROWS - 1}
    )`;
  }
  return id;
}
