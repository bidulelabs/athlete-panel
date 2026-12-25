import { randomUUID } from 'node:crypto';
import {
  historicalScope,
  raceReviewLessonLimit,
  sameRecording,
  type EntityChange,
  type GrantScope,
  type RaceResultCommand,
  type RaceReview,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { loadWorkspace } from '../../instance/services';
import { applyCommands } from '../training/public/server';
import { readRaceIntervals, verifySplitEvidence } from './recording-coverage';
import { readRaceHistory } from './race-history';
import { freezePlan, writtenForEarlierCourse } from './race-review';
import { analysisInTransaction } from './service';

// Rebuild a single, allowlisted review edit under the same lock as owner application.
// Replay server-issued identities and freeze time, never an assistant-supplied snapshot.
export async function simulateRaceResult(
  tx: Transaction,
  grantId: string,
  access: GrantScope,
  command: RaceResultCommand,
  expected: string,
  prior: EntityChange[] = [],
) {
  const history = historicalScope(access);
  const grant = history?.raceHistory;
  assert(
    history &&
      grant?.read &&
      grant.raceResults?.structured &&
      grant.raceResults.propose &&
      (!command.suggestedLessons || grant.raceLessons?.propose),
    'forbidden',
    'Approve result proposals and any lesson suggestions for this race.',
    403,
  );
  const { raceId, values, suggestedLessons = [] } = command;
  const [row] = (await readRaceHistory(tx, { raceIds: [raceId] }, history, grantId)).rows;
  assert(row, 'forbidden', 'Choose a past race in shared history.', 403);
  assert(
    row.result?.contextDigest === expected,
    'stale_context',
    'Refresh race-history and check the race, recording and result again.',
    409,
  );
  // Recheck the recording, grant and exact range on submit, owner review and apply.
  const evidence = suggestedLessons.flatMap((l) => (l.evidence ? [l.evidence] : []));
  if (evidence.length) {
    const stamp = evidence[0]!.stamp;
    assert(
      evidence.length <= 4 && evidence.every((e) => sameRecording(e.stamp, stamp)),
      'invalid_interval',
      'Use up to four lessons from the same recording.',
      400,
    );
    const sections = evidence.flatMap(({ split, interval }) =>
      split ? [{ split, interval }] : [],
    );
    if (sections.length)
      await verifySplitEvidence(tx, access, { sourceRaceId: raceId, stamp, sections });
    const ranges = evidence.filter((e) => !e.split);
    if (ranges.length)
      await readRaceIntervals(
        tx,
        { raceId, stamp, intervals: ranges.map((e) => e.interval) },
        access,
      );
  }
  const state = await loadWorkspace(tx, undefined, { records: 'linked' });
  const saved = state.raceReviews.find((r) => r.eventId === raceId);
  const proposed = prior.find((c) => c.entity === 'raceReview')?.after as RaceReview | undefined;
  const lessons = saved?.lessons ?? [];
  assert(
    lessons.length + suggestedLessons.length <= raceReviewLessonLimit,
    'too_many_lessons',
    `The review can hold up to ${raceReviewLessonLimit} lessons.`,
    400,
  );
  const patch = {
    ...values,
    ...(suggestedLessons.length && {
      lessons: [
        ...lessons,
        ...suggestedLessons.map((l, i) => ({
          ...l,
          id: proposed?.lessons[lessons.length + i]?.id ?? randomUUID(),
        })),
      ],
    }),
  };
  let planned: RaceReview['planned'] = null;
  const plan = state.racePlans.find((p) => p.eventId === raceId);
  if (!saved && plan) {
    const analysis = await analysisInTransaction(raceId, tx);
    const courseId = analysis.course?.id ?? null;
    assert(
      !writtenForEarlierCourse(plan, courseId),
      'stale_context',
      'Check the saved plan against the course in Preparation first.',
      409,
    );
    planned = freezePlan(
      plan,
      analysis.estimate,
      analysis.sections,
      state.profile?.nutrition?.products ?? [],
      proposed?.planned ? new Date(proposed.planned.frozenAt) : new Date(),
      courseId,
    );
    planned.fueling.forEach((f, i) => {
      f.id = proposed?.planned?.fueling[i]?.id ?? f.id;
    });
  }
  // No raw review command crosses the agent boundary. Training validates the full merged record.
  const result = applyCommands(
    state,
    [
      saved
        ? {
            action: 'raceReview.update',
            id: saved.id,
            expectedRevision: saved.revision,
            values: patch,
          }
        : {
            action: 'raceReview.create',
            values: {
              id: proposed?.id ?? randomUUID(),
              eventId: raceId,
              raceDate: row.date,
              planned,
              ...patch,
            },
          },
    ],
    { actor: 'owner' },
  );
  assert(
    result.changes.length === 1 && result.changes[0]?.entity === 'raceReview',
    'unchanged_result',
    'Propose a change to this result.',
    409,
  );
  return { ...result, watchSeconds: row.result.watch?.durationSeconds ?? null };
}
