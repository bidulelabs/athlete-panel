import {
  historicalScope,
  planningScope,
  raceOverviewSchema,
  raceSelectionSchema,
  type GrantScope,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { loadProfile } from '../../instance/services';
import { racePreparationInPeriod } from '../training/public/server';
import { todayInTimeZone } from '../training/public/shared';
import { analysisInTransaction } from './service';
import { readRaceHistory } from './race-history';
import { raceOverview } from './overview-model';

function selectedRace(
  tx: Transaction,
  raceId: string,
  today: string,
  planning: ReturnType<typeof planningScope>,
) {
  return planning?.raceIds?.includes(raceId) && !planning.logOnly
    ? racePreparationInPeriod(
        tx,
        raceId,
        planning.from > today ? planning.from : today,
        planning.to ?? '9999-12-31',
      )
    : null;
}

export async function readAgentOverview(tx: Transaction, body: unknown, access: GrantScope) {
  const { raceId } = raceSelectionSchema.parse(body);
  const today = todayInTimeZone((await loadProfile(tx))?.timezone);
  const planning = planningScope(access);
  const scope = historicalScope(access);
  const selection = await selectedRace(tx, raceId, today, planning);
  const history =
    scope?.raceHistory?.read && (!selection || selection.race.date === today)
      ? await readRaceHistory(tx, { raceIds: [raceId], year: 'all' }, scope)
      : undefined;
  const row = history?.rows[0];
  const race =
    selection?.race ??
    (row && { id: row.id, title: row.title, date: row.date, raceType: row.type });
  assert(
    race,
    'forbidden',
    'Choose a race within the approved planning or race history selection.',
    403,
  );
  return raceOverviewSchema.parse(
    raceOverview({
      race,
      today,
      history,
      planning: selection
        ? {
            plan: selection.plan,
            analysis: await analysisInTransaction(raceId, tx),
            adjustments: !!planning?.allowRaceScenarios,
          }
        : undefined,
    }),
  );
}
