import {
  fuelingQuerySchema,
  includesAgentDate,
  planningScope,
  type FuelingEvidence,
  type GrantScope,
  type WorkspaceState,
  type AgentCommand,
  type Command,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { queryFueling, checkFuelingAccess } from '../../instance/race-context';
import { effectiveDate, todayInTimeZone } from '../training/public/shared';
import { scopedGrantRead } from './race-access';

export function fuelingForToken(token: string, body: unknown) {
  const query = fuelingQuerySchema.parse(body);
  return scopedGrantRead(
    token,
    (tx, access, grantId) => queryFueling(tx, query, { access, grantId }),
    checkFuelingAccess,
  );
}

export async function checkFuelingSource(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  evidence: FuelingEvidence,
  state: WorkspaceState,
  commands: readonly (AgentCommand | Command)[],
) {
  const p = planningScope(access),
    { raceId, trial } = evidence.query,
    c = commands[0];
  const race = state.events.find((e) => e.id === raceId && e.kind === 'race');
  const today = todayInTimeZone(state.profile?.timezone);
  assert(
    p &&
      !p.logOnly &&
      p.raceIds?.includes(raceId) &&
      p.includeRehearsals &&
      race &&
      race.date >= today &&
      commands.length === 1 &&
      c,
    'forbidden',
    'Choose one eligible race and a separate rehearsal or race plan change.',
    403,
  );
  const page = await queryFueling(tx, evidence.query, { access, grantId });
  assert(
    page.fuelingEvidence.digest === evidence.digest,
    'stale_context',
    'Fueling evidence changed. Refresh the comparison and draft a new proposal.',
    409,
  );
  if (trial) {
    assert(
      c.action === 'workout.create' &&
        c.values.kind !== 'rest' &&
        c.values.durationSeconds === trial.durationSeconds &&
        page.trial &&
        (c.values.notes?.includes(page.trial.instruction) ||
          c.values.title.includes(page.trial.instruction)),
      'invalid_trial',
      'Add one workout of the trial duration. Include the exact untested trial instruction in its title or permitted notes.',
      400,
    );
    const date = effectiveDate(c.values, state.plans);
    assert(
      date &&
        date > today &&
        date < race.date &&
        includesAgentDate(p, date) &&
        (!p.workoutDates || includesAgentDate(p.workoutDates, date)),
      'forbidden',
      'Choose a shared future day before the race.',
      403,
    );
  } else {
    const onlyNutrition =
      (c.action === 'racePlan.create' || c.action === 'racePlan.update') &&
      Object.entries(c.values).every(
        ([key, v]) =>
          v === undefined ||
          ['nutrition', 'courseId'].includes(key) ||
          (c.action === 'racePlan.create' &&
            (['eventId', 'id'].includes(key) || v === '' || (Array.isArray(v) && v.length === 0))),
      );
    assert(
      onlyNutrition &&
        ((c.action === 'racePlan.create' && c.values.eventId === raceId && c.values.nutrition) ||
          (c.action === 'racePlan.update' &&
            state.racePlans.some((r) => r.id === c.id && r.eventId === raceId) &&
            c.values.nutrition)),
      'forbidden',
      'Use a nutrition plan for the selected race. Propose saved settings separately.',
      403,
    );
  }
  const [live] =
    await tx`select 1 from host.grants where id=${grantId} and not revoked and expires_at>clock_timestamp()`;
  assert(live, 'invalid_grant', 'Fueling access expired. Request a new review.', 403);
  return page;
}
