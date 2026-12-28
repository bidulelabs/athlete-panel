import { randomUUID } from 'node:crypto';
import { connection } from '../../packages/host/src/db';
import { digest, randomToken, canonical } from '../../packages/host/src/crypto';
import { mutate } from '../../plugins/training/service';
import { legacyAgentGrants, previousRole } from '../fixtures/legacy-agent-grants';

// Only called on newly created, isolated databases with the historical journal.
export async function seedPreviousConnections(schema: 9 | 10) {
  const sql = connection();
  const credentials = new Map<string, { id: string; token: string }>();
  for (const [label, scope] of Object.entries({
    ...legacyAgentGrants,
    direct: legacyAgentGrants.unversioned,
    expired: legacyAgentGrants.planWithLogs,
    revoked: legacyAgentGrants.unversioned,
    ...(schema === 10 && { previousRole }),
  })) {
    const id = randomUUID(),
      token = randomToken(),
      pairing = randomUUID();
    credentials.set(label, { id, token });
    await sql`insert into host.grants(id,label,token_hash,scope,expires_at,revoked)
      values(${id},${label},${digest(token)},${sql.json(scope)},now()+${label === 'expired' ? -1 : 1}*interval '1 hour',${label === 'revoked'})`;
    if (label === 'direct') continue;
    const approval = {
      id: pairing,
      code: 'ABCD-1234',
      label,
      expiresInHours: 24,
      ...(label === 'demoSample' && { demoSessionHash: digest('synthetic visitor') }),
    };
    await sql`insert into agent_bridge.connections(id,label,token_hash,code,status,grant_id,approval)
      values(${pairing},${label},${digest(token)},${approval.code},'approved',${id},${sql.json(approval)})`;
    if (label === 'previousRole')
      await sql`insert into agent_bridge.role_approvals(id,grant_id,receipt)
      values(${previousRole.decisionId},${id},${sql.json({ reason: 'pairing', scope })})`;
  }
  const pending = randomUUID(),
    pendingToken = randomToken(),
    code = 'ABCD-4567';
  await sql`insert into agent_bridge.connections(id,label,token_hash,code)
    values(${pending},'In progress',${digest(pendingToken)},${code})`;
  await sql`insert into agent_bridge.connections(id,label,token_hash,code,requested_log)
    values(${randomUUID()},'Weights',${digest(randomToken())},'AAAA-1111','{"action":"workout.logStrengthLoads","performedDate":"2026-10-05"}')`;
  const commands = ['2026-10-03', '2026-10-04'].map((date) => ({
    action: 'workout.create' as const,
    values: {
      sport: 'running',
      title: 'Steady run',
      schedule: { kind: 'independent' as const, date },
      durationSeconds: 1800,
    },
  }));
  const change = await mutate({ commands, idempotencyKey: randomUUID() });
  const decision = {
    objective: 'Aerobic conditioning',
    decision: 'Keep both runs easy',
    rationale: 'Recover after the long run',
  };
  const context = { coachingDecisionDigest: digest(canonical(decision)) };
  const grantId = credentials.get('planWithLogs')!.id;
  const draft = randomUUID(),
    race = randomUUID(),
    applied = randomUUID();
  await sql`insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest,result,decided_at) values
    (${draft},${grantId},'pending','Old draft','[]','[]','{}',${digest(draft)},null,null),
    (${race},${grantId},'pending','Old race import','[{"action":"raceImport.submit","dates":["2026-10-05"],"rows":[{}]}]','[]','{"kind":"raceImport"}',${digest(race)},null,null),
    (${applied},${grantId},'applied','Two runs',${sql.json(commands)},${sql.json(change.changes)},${sql.json(context)},${digest(applied)},${sql.json(change)},now())`;
  await sql`insert into agent_bridge.coaching_decisions(proposal_id,decision) values(${applied},${sql.json(decision)})`;
  await sql`insert into agent_bridge.planning_reads(grant_id,digest,snapshot) values(${grantId},${digest(draft)},'{}')`;
  await sql`insert into agent_bridge.workout_reviews(proposal_id,review_digest,expires_at)
    values(${draft},${digest(draft)},now()+interval '1 hour')`;
  await sql`insert into agent_bridge.proposal_files(id,proposal_id,original,media_type)
    values(${randomUUID()},${draft},${Buffer.from('staged')},'text/plain')`;
  if (schema === 10)
    await sql`insert into agent_bridge.proposal_access(proposal_id,revision,expires_at)
    values(${race},${digest(race)},now()+interval '1 hour')`;
  return { credentials, pending, pendingToken, code, draft, race, applied, changeId: change.id };
}

// Includes IDs, lifecycle state, immutable payloads, change and undo records.
// Only grants, handoffs and temporary authorization material may change at cutover.
export async function retainedEvidence(schema: 9 | 10) {
  const sql = connection();
  return digest(
    JSON.stringify({
      approvals:
        schema === 10
          ? [...(await sql`select * from agent_bridge.role_approvals order by id`)]
          : [],
      training: [...(await sql`select * from training.records order by kind,id`)],
      changes: [...(await sql`select * from host.changes order by id`)],
      proposals: [...(await sql`select * from host.proposals order by id`)],
      decisions: [
        ...(await sql`select * from agent_bridge.coaching_decisions order by proposal_id`),
      ],
      grants: [...(await sql`select id,label,scope,expires_at from host.grants order by id`)],
    }),
  );
}
