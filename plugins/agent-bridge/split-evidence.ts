import {
  planningScope,
  type GrantScope,
  type PacingEvidence,
  type WorkspaceState,
  type Command,
  type AgentCommand,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { checkSplitEvidence } from '../../instance/race-context';
import { todayInTimeZone } from '../training/public/shared';

export async function checkPacingSource(
  tx: Transaction,
  access: GrantScope,
  evidence: PacingEvidence,
  before: WorkspaceState,
  commands: readonly (Command | AgentCommand)[],
) {
  const scope = planningScope(access);
  const command = commands[0];
  const target = before.events.find((e) => e.id === evidence.targetRaceId);
  assert(
    target &&
      target.kind === 'race' &&
      scope?.raceIds?.includes(target.id) &&
      target.date >= scope.from &&
      (!scope.to || target.date <= scope.to) &&
      target.date > todayInTimeZone(before.profile?.timezone),
    'forbidden',
    'Choose an upcoming race in the approved planning dates and selected races.',
    403,
  );
  assert(
    commands.length === 1 &&
      command &&
      (command.action === 'racePlan.create' || command.action === 'racePlan.update') &&
      command.values.pacing?.length &&
      (command.action === 'racePlan.create'
        ? command.values.eventId
        : before.racePlans.find((p) => p.id === command.id)?.eventId) === target.id,
    'invalid_pacing_target',
    'Cite recorded splits for one pacing proposal on the named race.',
    400,
  );
  await checkSplitEvidence(tx, access, evidence);
}
