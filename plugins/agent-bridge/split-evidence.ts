import {
  planningScope,
  type GrantScope,
  type PacingEvidence,
  type WorkspaceState,
  type Command,
  type AgentCommand,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { canonical } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { checkSplitEvidence } from '../../instance/race-context';
import { todayInTimeZone } from '../training/public/shared';

export function checkPacingTarget(
  access: GrantScope,
  evidence: Pick<PacingEvidence, 'targetRaceId'>,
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
      command.values.pacing?.length,
    'invalid_pacing_target',
    'Cite recorded splits for one pacing proposal on the named race.',
    400,
  );
  const existing =
    command.action === 'racePlan.update'
      ? before.racePlans.find((plan) => plan.id === command.id)
      : undefined;
  const fields =
    command.action === 'racePlan.create'
      ? ['id', 'eventId', 'courseId', 'briefing', 'pacing']
      : ['courseId', 'pacing'];
  // ID assignment may add undefined placeholders for omitted stations and gear.
  assert(
    (command.action === 'racePlan.create' ? command.values.eventId : existing?.eventId) ===
      target.id &&
      Object.entries(command.values).every(
        ([field, value]) => value === undefined || fields.includes(field),
      ) &&
      canonical(existing?.pacing ?? []) !== canonical(command.values.pacing),
    'invalid_pacing_target',
    'Change only pacing for the selected race. Include a briefing only when creating a plan.',
    400,
  );
}
export async function checkPacingSource(
  tx: Transaction,
  access: GrantScope,
  evidence: PacingEvidence,
  before: WorkspaceState,
  commands: readonly (Command | AgentCommand)[],
) {
  checkPacingTarget(access, evidence, before, commands);
  await checkSplitEvidence(tx, access, evidence);
}
