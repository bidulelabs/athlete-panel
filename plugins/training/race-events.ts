import { eventSchema } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { trainingRepository } from './repository';

/** Project only identifiers, with stable ordering for races on the same day. */
export async function raceIdsInPeriod(tx: Transaction, from: string | null, to: string) {
  const rows = await tx<{ id: string }[]>`
    select id from training.records
    where kind='event' and not deleted and data->>'kind'='race'
      and data->>'date' <= ${to} ${from ? tx`and data->>'date' >= ${from}` : tx``}
    order by data->>'date' desc, id`;
  return rows.map(({ id }) => id);
}

/** Public read projection; consumers never query Training's tables or duplicate its race records. */
export async function findRaceEvent(id: string, tx?: Transaction) {
  const records = await trainingRepository.select('event', { ids: [id] }, tx);
  const event = records[0] ? eventSchema.parse(records[0]) : null;
  return event?.kind === 'race'
    ? {
        id: event.id,
        title: event.title,
        date: event.date,
        revision: event.revision,
        raceType: event.raceType,
      }
    : null;
}
