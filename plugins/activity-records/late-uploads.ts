import type { Transaction } from '../../packages/host/src/db';
import { enqueue } from '../../packages/host/src/jobs';

export const LATE_UPLOAD_DAYS = 30;

export async function enqueueLateUploadCheckOncePerDay(
  tx: Transaction,
  check: {
    pluginId: string;
    kind: string;
    today: string;
    localDateOf: (instant: Date) => string;
    payload: unknown;
    priority: number;
  },
) {
  const [latest] = await tx<
    { created_at: Date }[]
  >`select created_at from host.jobs where plugin_id=${check.pluginId} and kind=${check.kind} order by created_at desc limit 1`;
  if (latest && check.localDateOf(latest.created_at) === check.today) return;
  await enqueue(tx, check.pluginId, check.kind, check.payload, check.priority);
}
