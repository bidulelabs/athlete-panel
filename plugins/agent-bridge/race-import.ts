import { bindProposal, currentProposal, scopeRevision, isRoleGrant } from './role-policy';
import { effectiveGrant } from './workout-dates';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  raceImportCheckSchema,
  raceImportSubmitSchema,
  raceImportStatusQuerySchema,
  raceImportInspectSchema,
  raceImportPreviewSchema,
  raceImportApplySchema,
  raceImportSavedSchema,
  raceImportCheckResultSchema,
  raceImportStatusSchema,
  raceImportReceiptSchema,
  raceImportLimits,
  type GrantScope,
  type ImportChoice,
  type ImportProjection,
  type EntityChange,
} from '@athlete-panel/contracts';
import {
  checkRaceImport,
  isRaceAnalysisEnabled,
  writeRecordedRoutes,
} from '../../instance/race-context';
import { withRecordedRoutes } from '../../instance/recorded-route';
import { persistAndAudit } from '../../instance/commit';
import { readSnapshot, transaction, type Transaction } from '../../packages/host/src/db';
import { assert, AppError, RateLimitError } from '../../packages/host/src/errors';
import { canonical, digest } from '../../packages/host/src/crypto';
import { idempotent } from '../../packages/host/src/idempotency';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { checkRaceDuplicates } from './race-duplicates';
import {
  importCapabilities,
  simulation,
  importDetails,
  visibleImport,
  currentImport,
} from './import-instructions';
import { grantForToken, scopedRaceRead, markApplied, activeRouteApproval } from './race-access';
import {
  revisionFields,
  revisionFor,
  unexpired,
  verifyContent,
  supersede,
  type RevisionColumns,
} from './revisions';
import { sharesRaceStatus } from './race-proposals';

const hash = (value: unknown) => digest(canonical(value));
const stale = 'Race evidence or the selection changed. Refresh and preview the selection again.';
function requirePrivate() {
  assert(
    !isPublicDemo() && isRaceAnalysisEnabled(),
    'forbidden',
    'Race imports require a private workspace with Race analysis.',
    403,
  );
}
export function checkImportForToken(token: string, body: unknown) {
  requirePrivate();
  const { rows } = raceImportCheckSchema.parse(body);
  return scopedRaceRead(token, async (tx, access, grantId) => {
    const capabilities = importCapabilities(access);
    assert(capabilities, 'forbidden', 'Share Race history for this import.', 403);
    const { projection } = await checkRaceImport(
      tx,
      rows,
      simulation(grantId, access, rows, new Date().toISOString()),
    );
    return raceImportCheckResultSchema.parse({ ...projection, capabilities });
  });
}

export function submitImport(token: string, body: unknown) {
  requirePrivate();
  const input = raceImportSubmitSchema.parse(body);
  return transaction(async (tx) => {
    const grant = await grantForToken(token, tx);
    const access = await effectiveGrant(tx, grant.scope);
    const grantId: string = grant.id;
    assert(importCapabilities(access), 'forbidden', 'Share Race history for this import.', 403);
    const receipt = await idempotent(
      tx,
      input.idempotencyKey,
      {
        operation: 'race-import',
        grantId,
        access,
        input,
        ...(isRoleGrant(grant.scope) && { revision: await scopeRevision(tx, grant.scope) }),
      },
      async () => {
        const revision = await revisionFor(tx, grantId, input);
        const id = randomUUID();
        const frozenAt = new Date().toISOString();
        const { rows, contextDigest, summary } = input;
        const { projection, changes } = await checkRaceImport(
          tx,
          rows,
          simulation(grantId, access, rows, frozenAt, { id }),
        );
        assert(
          projection.contextDigest === contextDigest,
          'stale_context',
          'Refresh race-import-check before submitting.',
          409,
        );
        assert(
          projection.rows.some(
            (r) => r.operations.length && !r.request.skip && r.identity !== 'blocked',
          ),
          'unchanged_import',
          'No eligible changes. Correct the flagged rows and check again.',
          409,
        );
        const commands = [
          {
            action: 'raceImport.submit',
            snapshot: hash({ scope: access, projection }),
            rows,
            frozenAt,
            dates: projection.rows.map((r) => r.date),
          },
        ];
        await checkRaceDuplicates(
          tx,
          { id: grantId, scope: access },
          input,
          revision,
          commands,
          changes,
        );
        const checksum = hash({
          ...revisionFields(revision),
          commands,
          changes,
          summary,
          contextDigest,
        });
        const context = { kind: 'raceImport', scope: access, digest: contextDigest, projection };
        await tx`insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest,proposal_title,replaces,predecessors)
       values(${id},${grantId},'pending',${summary},${tx.json(commands as never)},${tx.json(changes as never)},${tx.json(context as never)},${checksum},${revision.title},${revision.replaces}::uuid[],${revision.predecessors}::uuid[])`;
        await bindProposal(tx, id, grant.scope);
        return raceImportReceiptSchema.parse({
          id,
          digest: checksum,
          status: 'pending',
          ...(sharesRaceStatus(access) && { ownerPath: '/agent?proposal=' + id }),
        });
      },
    );
    const live = await grantForToken(token, tx);
    assert(
      live.id === grantId && canonical(live.scope) === canonical(grant.scope),
      'invalid_grant',
      'Refresh your connection.',
      401,
    );
    return receipt;
  });
}

type Stored = RevisionColumns & {
  id: string;
  digest: string;
  summary: string;
  commands: unknown[];
  changes: EntityChange[];
  context: { digest: string; scope: GrantScope; projection: ImportProjection };
  grant_id: string;
  scope: unknown;
  active: boolean;
  status: 'pending' | 'applied' | 'rejected' | 'expired' | 'superseded' | 'undone';
  result: { receipt: ImportProjection; created: Record<string, string> } | null;
};
async function stored(tx: Transaction, id: string, grantId?: string, writing = false) {
  const [p] = await tx<Stored[]>`
   select p.id,p.grant_id,p.proposal_title as title,p.replaces,p.predecessors,p.summary,p.commands,p.changes,p.digest,p.context,p.result,
    case when p.status='pending' and not (${unexpired(tx, writing, true)}) then 'expired'
     when p.status='applied' and exists(select 1 from host.changes where id=(p.result->>'id')::uuid and undone_at is not null) then 'undone'
     else p.status end as status,
    g.scope,not g.revoked and g.expires_at>clock_timestamp() as active
   from host.proposals p join host.grants g on g.id=p.grant_id where p.id=${id}
    and p.context->>'kind'='raceImport' ${grantId ? tx`and p.grant_id=${grantId}` : tx``}
    ${writing ? tx`for update of p,g` : tx``}`;
  assert(p, 'proposal_unavailable', 'This race import is unavailable.', 404);
  return p;
}

export function importStatusForToken(token: string, body: unknown) {
  requirePrivate();
  const { proposalId, page = 1 } = raceImportStatusQuerySchema.parse(body);
  return scopedRaceRead(token, async (tx, access, grantId) => {
    assert(sharesRaceStatus(access), 'forbidden', 'Approve race proposal status first.', 403);
    const p = await stored(tx, proposalId, grantId);
    const command = importDetails(p.commands);
    assert(
      command &&
        canonical(p.context.scope) === canonical(access) &&
        (await visibleImport(
          tx,
          access,
          command,
          p.status === 'applied' ? p.result?.created : undefined,
        )),
      'proposal_unavailable',
      'This race import is unavailable.',
      404,
    );
    const { status } = p;
    const applied = p.result?.receipt;
    const start = (page - 1) * raceImportLimits.page;
    const end = start + raceImportLimits.page;
    const rows = [];
    for (const [delta, row] of command.rows.slice(start, end).entries()) {
      const decision = applied?.rows[start + delta];
      const submitted = p.context.projection.rows[start + delta]?.decision;
      const saved = decision?.decision === 'applied';
      const created =
        saved && row.create && status === 'applied' ? p.result?.created[row.ref] : undefined;
      rows.push({
        ref: row.ref,
        raceId: row.raceId ?? created,
        decision: saved
          ? status
          : (decision?.decision ??
            (status === 'pending' && submitted !== 'selected' ? submitted : status)),
        ...(saved && {
          operations: decision.operations,
          downloaded: ['download', 'attempt'].includes(decision.track),
        }),
      });
    }
    const recovery = {
      pending:
        status === 'pending' &&
        (await currentImport(tx, p.context.scope, grantId, command, p.context.digest, p.id))
          ? 'Ask the owner to review and preview the selection.'
          : 'Evidence changed. Ask the owner to refresh and preview again.',
      applied: 'Read saved races. Review skipped or unresolved rows separately.',
      rejected: 'Ask the owner before retrying with retryRejected.',
      expired: 'Refresh evidence and submit a new proposal.',
      superseded: 'Check race-proposals for the replacement.',
      undone: 'Read current race history before preparing another import.',
    }[status];
    return raceImportStatusSchema.parse({
      proposalId,
      status,
      ownerPath: '/agent?proposal=' + proposalId,
      rows,
      counts: applied?.counts,
      nextPage: end < command.rows.length ? page + 1 : null,
      recovery,
    });
  });
}

type Target = z.infer<typeof raceImportInspectSchema>;
async function evaluate(
  tx: Transaction,
  input: Target,
  selection?: ImportChoice[],
  writing = false,
) {
  const p = await stored(tx, input.id, undefined, writing);
  const command = importDetails(p.commands);
  assert(
    command && p.digest === input.digest && p.status === 'pending',
    'proposal_unavailable',
    'This version is no longer pending. Reopen Agent workspace.',
    409,
  );
  verifyContent(p);
  assert(
    command.snapshot === hash({ scope: p.context.scope, projection: p.context.projection }),
    'digest_mismatch',
    'The saved race import evidence changed. Request a fresh proposal.',
    409,
  );
  const access = await effectiveGrant(tx, p.scope);
  assert(
    p.active &&
      (await currentProposal(tx, p.id, p.scope)) &&
      canonical(p.context.scope) === canonical(access),
    'invalid_grant',
    'This connection expired or changed. Request a fresh proposal.',
    403,
  );
  const ctx = simulation(p.grant_id, access, command.rows, command.frozenAt, {
    id: p.id,
    original: p.context.digest,
  });
  const simulated = await checkRaceImport(tx, command.rows, ctx, selection);
  return { ...simulated, p };
}
export function inspectImport(body: unknown) {
  requirePrivate();
  const input = raceImportInspectSchema.parse(body);
  return readSnapshot(async (tx) => (await evaluate(tx, input)).projection);
}
export function previewImport(body: unknown) {
  requirePrivate();
  const input = raceImportPreviewSchema.parse(body);
  return readSnapshot(async (tx) => {
    const { projection } = await evaluate(tx, input, input.selected);
    assert(input.contextDigest === projection.contextDigest, 'stale_context', stale, 409);
    return projection;
  });
}
export async function applyImport(body: unknown) {
  requirePrivate();
  const input = raceImportApplySchema.parse(body);
  let affected: string | undefined;
  try {
    return await withRecordedRoutes(
      (tx, downloaded) =>
        idempotent(
          tx,
          input.idempotencyKey,
          { operation: 'race-import-apply', input },
          async () => {
            const { projection, p, links, changes } = await evaluate(
              tx,
              input,
              input.selected,
              true,
            );
            assert(
              input.contextDigest === projection.contextDigest &&
                input.version === projection.version,
              'stale_context',
              stale,
              409,
            );
            for (const link of links) {
              if (link.route !== 'provider' && link.route !== 'tryGarmin') continue;
              const race = projection.rows.find(
                (row) => row.chosen && row.request.link?.activityId === link.activityId,
              );
              affected = race && race.title + ' (' + race.date + ')';
              await writeRecordedRoutes(tx, [link], changes, downloaded);
              affected = undefined;
            }
            const id = await persistAndAudit(tx, changes, p.summary, 'agent');
            for (const row of projection.rows)
              if (row.decision === 'selected') row.decision = 'applied';
            const output = raceImportSavedSchema.parse({
              id,
              proposalId: p.id,
              receipt: projection,
            });
            await supersede(tx, p);
            const created = Object.fromEntries(
              changes.flatMap((c) =>
                c.entity === 'event' && c.after && 'pastRace' in c.after && c.after.pastRace
                  ? [[c.after.pastRace.draftRef, c.id]]
                  : [],
              ),
            );
            const kinds = { create: 'pastRace', link: 'raceLink', result: 'raceResult' } as const;
            const appliedTargets = projection.rows.flatMap(({ decision, operations, request }) =>
              decision === 'applied'
                ? operations.map((operation) => ({
                    kind: kinds[operation],
                    ...(request.raceId ? { raceId: request.raceId } : { draftRef: request.ref }),
                  }))
                : [],
            );
            const audited = { ...output, created, appliedTargets };
            await markApplied(tx, audited, true);
            return output;
          },
        ),
      () => activeRouteApproval(input, true),
    );
  } catch (error) {
    // Preserve Retry-After for the owner, including when a later download
    // aborts a selection for multiple editions of the same race.
    if (affected && error instanceof RateLimitError)
      throw new RateLimitError(
        error.retryAfterSeconds,
        'Garmin limited the download for ' +
          affected +
          '. Nothing changed. Clear the track option and preview again, or wait.',
      );
    if (
      affected &&
      error instanceof AppError &&
      ['no_route', 'no_gps', 'garmin_unavailable'].includes(error.code)
    )
      throw new AppError(
        error.code,
        error.message +
          ' Check GPS for ' +
          affected +
          '. Clear the track option or exclude the affected races and preview again.',
        error.status,
      );
    throw error;
  }
}
