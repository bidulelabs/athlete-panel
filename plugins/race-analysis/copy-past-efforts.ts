import { randomUUID } from 'node:crypto';
import {
  raceCopyFromResultSchema,
  raceCopyFromSchema,
  raceCopyFromUndoSchema,
  racePastEffortsToCopySchema,
  raceSelectionSchema,
  referenceLimit,
  type RacePlan,
} from '@athlete-panel/contracts';
import { connection, transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { idempotent, storedResult } from '../../packages/host/src/idempotency';
import { applyOwnerCommands, undoChangeInTransaction } from '../training/public/server';
import { readCourse } from './repository';
import { bumpCourseRevision, requireRace, writeCourse } from './service';

type StoredEffort = {
  asset_id: string;
  title: string;
  duration_seconds: number | null;
  duration_source: string;
  terrain: number;
  sha256: string;
};

type OtherRaceEffort = StoredEffort & { race_id: string; revision: number };

export function pickEffortsToCopy(
  sourceEfforts: readonly StoredEffort[],
  fileHashesInRace: readonly string[],
) {
  const seen = new Set(fileHashesInRace);
  const effortsToCopy: StoredEffort[] = [];
  for (const effort of sourceEfforts)
    if (!seen.has(effort.sha256)) {
      seen.add(effort.sha256);
      effortsToCopy.push(effort);
    }
  return { effortsToCopy, skipped: sourceEfforts.length - effortsToCopy.length };
}

const readEfforts = (raceId: string, tx: Transaction) =>
  tx<
    StoredEffort[]
  >`select r.asset_id,r.title,r.duration_seconds,r.duration_source,r.terrain,a.sha256 from race_analysis.reference_efforts r join race_analysis.assets a on a.id=r.asset_id where r.race_id=${raceId} order by r.title,r.id`;

export async function readPastEffortsToCopy(body: unknown) {
  const { raceId } = raceSelectionSchema.parse(body);
  return connection().begin('isolation level repeatable read read only', async (tx) => {
    await requireRace(raceId, tx);
    const { revision } = await readCourse(raceId, tx);
    const fileHashesInRace = (await readEfforts(raceId, tx)).map((effort) => effort.sha256);
    const otherRacesEfforts = await tx<
      OtherRaceEffort[]
    >`select r.race_id,c.revision,r.asset_id,r.title,r.duration_seconds,r.duration_source,r.terrain,a.sha256 from race_analysis.reference_efforts r join race_analysis.assets a on a.id=r.asset_id join race_analysis.courses c on c.race_id=r.race_id where r.race_id<>${raceId} order by r.race_id,r.title,r.id`;
    const effortsByRace = new Map<string, OtherRaceEffort[]>();
    for (const effort of otherRacesEfforts)
      effortsByRace.set(effort.race_id, [...(effortsByRace.get(effort.race_id) ?? []), effort]);
    const sources = [...effortsByRace].map(([sourceRaceId, efforts]) => {
      const { effortsToCopy, skipped } = pickEffortsToCopy(efforts, fileHashesInRace);
      return {
        raceId: sourceRaceId,
        revision: efforts[0]!.revision,
        toCopy: effortsToCopy.length,
        skipped,
      };
    });
    return racePastEffortsToCopySchema.parse({
      revision,
      pastEffortsInRace: fileHashesInRace.length,
      sources,
    });
  });
}

export async function copyFromRace(body: unknown) {
  const input = raceCopyFromSchema.parse(body);
  assert(input.sourceRaceId !== input.raceId, 'invalid_copy', 'Choose another race to copy from.');
  return writeCourse('copy-from-race', input, async (current, tx) => {
    await requireRace(input.sourceRaceId, tx);
    assert(
      (await readCourse(input.sourceRaceId, tx)).revision === input.expectedSourceRevision,
      'STALE_REVISION',
      'The past efforts of the race to copy from changed. Reload saved data and review them before copying.',
      409,
    );
    const fileHashesInRace = (await readEfforts(input.raceId, tx)).map((effort) => effort.sha256);
    const { effortsToCopy, skipped } = pickEffortsToCopy(
      await readEfforts(input.sourceRaceId, tx),
      fileHashesInRace,
    );
    assert(
      effortsToCopy.length > 0,
      'nothing_to_copy',
      'Every past effort of that race is already in this race, or it has none.',
      409,
    );
    assert(
      fileHashesInRace.length + effortsToCopy.length <= referenceLimit,
      'reference_limit',
      `Keep at most ${referenceLimit} past efforts per race. Remove some before copying.`,
    );
    const racePlanChange = input.command ? await applyOwnerCommands(tx, [input.command]) : null;
    assert(
      racePlanChange === null ||
        (racePlanChange.changes.length === 1 &&
          (racePlanChange.changes[0]!.after as RacePlan | null)?.eventId === input.raceId),
      'invalid_copy',
      'The race plan to write belongs to another race.',
    );
    const { revision } = await bumpCourseRevision(input.raceId, current, tx);
    const referenceIds: string[] = [];
    for (const effort of effortsToCopy) {
      const id = randomUUID();
      referenceIds.push(id);
      await tx`insert into race_analysis.reference_efforts(id,race_id,asset_id,title,duration_seconds,duration_source,terrain)
        values(${id},${input.raceId},${effort.asset_id},${effort.title},${effort.duration_seconds},${effort.duration_source},${effort.terrain})`;
    }
    return raceCopyFromResultSchema.parse({
      raceId: input.raceId,
      revision,
      changeId: racePlanChange?.id ?? null,
      referenceIds,
      skipped,
    });
  });
}

const undoConflictMessage =
  'A later change to the course or the past efforts prevents undoing the copy. No records were changed.';

export async function undoCopyFromRace(body: unknown) {
  const input = raceCopyFromUndoSchema.parse(body);
  return transaction((tx) =>
    idempotent(
      tx,
      input.idempotencyKey,
      { operation: 'race-analysis.copy-from-race-undo', ...input },
      async () => {
        await requireRace(input.raceId, tx);
        const copy = raceCopyFromResultSchema.safeParse(
          await storedResult(tx, input.copyIdempotencyKey),
        );
        assert(
          copy.success && copy.data.raceId === input.raceId,
          'undo_unavailable',
          'No copy into this race matches this undo.',
          409,
        );
        const current = await readCourse(input.raceId, tx);
        assert(current.revision === copy.data.revision, 'undo_conflict', undoConflictMessage, 409);
        const removed = await tx`delete from race_analysis.reference_efforts
          where id=any(${copy.data.referenceIds}) and race_id=${input.raceId} returning id`;
        assert(
          removed.length === copy.data.referenceIds.length,
          'undo_conflict',
          undoConflictMessage,
          409,
        );
        if (copy.data.changeId) {
          const [racePlanChange] =
            await tx`select undone_at from host.changes where id=${copy.data.changeId}`;
          if (!racePlanChange?.undone_at) await undoChangeInTransaction(tx, copy.data.changeId);
        }
        return bumpCourseRevision(input.raceId, current, tx);
      },
    ),
  );
}
