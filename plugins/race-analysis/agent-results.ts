import { randomUUID } from 'node:crypto';
import {
  historicalScope,
  publishedFields,
  resultLabels,
  raceReviewLessonLimit,
  sameRecording,
  type EntityChange,
  type GrantScope,
  type RaceResultCommand,
  type RaceFeedbackCommand,
  type RaceReview,
  type RaceResultSummary,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { loadWorkspace } from '../../instance/services';
import {
  attributedChanges,
  currentEvidence,
  resultDiscrepancies,
  sameReportedAnswer,
} from '../training/public/shared';
import { applyCommands } from '../training/public/server';
import { readRaceIntervals, verifySplitEvidence } from './recording-coverage';
import { readRaceHistory } from './race-history';
import { freezePlan, writtenForEarlierCourse, reviewActivity } from './race-review';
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
  coordinated?: {
    state: WorkspaceState;
    row: { date: string; result: RaceResultSummary };
    reviewId: string;
    frozenAt: string;
    fuelingId: (index: number) => string;
  },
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
  const { raceId, values, suggestedLessons = [], source, replaceFields = [] } = command;
  const published = !!grant.raceResults.published;
  assert(
    published ||
      (source === 'owner' &&
        !Object.keys(values).some((k) => Object.hasOwn(publishedFields, k)) &&
        !replaceFields.length),
    'forbidden',
    'Share published details and source evidence first.',
    403,
  );
  const row =
    coordinated?.row ??
    (await readRaceHistory(tx, { raceIds: [raceId] }, history, grantId)).rows[0];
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
  const state = coordinated?.state ?? (await loadWorkspace(tx, undefined, { records: 'linked' }));
  const saved = state.raceReviews.find((r) => r.eventId === raceId);
  const resultSource = source === 'owner' ? undefined : source;
  const changed = attributedChanges(saved, values, resultSource);
  const external = currentEvidence(saved).filter((e) => e.source !== 'owner');
  const overwrites = changed.filter(
    (k) =>
      saved?.[k] != null && (source !== 'owner' || external.some((e) => e.values[k] !== undefined)),
  );
  assert(
    !overwrites.length || published,
    'forbidden',
    'Ask the owner to check the saved source before replacing this result.',
    403,
  );
  assert(
    overwrites.length === replaceFields.length &&
      overwrites.every((k) => replaceFields.includes(k)),
    'result_conflict',
    'Ask which facts to keep. Omit saved facts or confirm each replacement in replaceFields: ' +
      overwrites.map((k) => resultLabels[k]).join(', '),
    409,
  );
  assert(
    source === 'owner' || changed.length > 0,
    'unchanged_result',
    'Use the selected source for changed facts only.',
    409,
  );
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
  const planned = saved ? null : await planForNewReview(tx, state, raceId, proposed, coordinated);
  // No raw review command crosses the agent boundary. Training validates the full merged record.
  // Freeze a new review against the simulated recording. Never replace the
  // original watch snapshot of an existing review when refreshing a result.
  const linked =
    coordinated && history.categories.includes('activities')
      ? state.raceLinks.find((l) => l.eventId === raceId)?.activityId
      : null;
  const activity =
    linked && state.activities.find((a) => a.id === linked && a.localDate === row.date);
  const result = applyCommands(
    state,
    [
      saved
        ? {
            action: 'raceReview.update',
            resultSource,
            id: saved.id,
            expectedRevision: saved.revision,
            values: patch,
          }
        : {
            action: 'raceReview.create',
            resultSource,
            values: {
              id: coordinated?.reviewId ?? proposed?.id ?? randomUUID(),
              ...(activity ? { activity: reviewActivity(activity) } : {}),
              eventId: raceId,
              raceDate: row.date,
              planned,
              ...patch,
            },
          },
    ],
    { actor: 'owner', resultRecordedOn: proposed?.resultEvidence?.at(-1)?.recordedOn },
  );
  assert(
    result.changes.length === 1 && result.changes[0]?.entity === 'raceReview',
    'unchanged_result',
    'Propose a change to this result.',
    409,
  );
  // Never construct a preflight from a raw review. Use only the same scoped
  // view returned by race-history plus caller-supplied values.
  const baseline = row.result;
  const watchSeconds = baseline.watch?.durationSeconds ?? null;
  const incoming = { ...baseline, ...values };
  const fields = changed.map((key) => {
    const previous = baseline.evidence?.find((e) => e.values[key] !== undefined);
    return {
      key,
      before: baseline[key] ?? null,
      after: incoming[key] ?? null,
      ...(key === 'resultsUrl' && baseline.resultsUrlWithheld && { beforeWithheld: true }),
      ...(previous && { previousSource: previous.source, previousStatus: previous.status }),
    };
  });
  return {
    ...result,
    watchSeconds,
    resultPreview: {
      fields,
      source,
      requiresOwnerConfirmation: true,
      ...(published && { discrepancies: resultDiscrepancies(incoming) }),
      ...(watchSeconds != null &&
        incoming.officialSeconds != null && {
          watchDifferenceSeconds: watchSeconds - incoming.officialSeconds,
        }),
    },
  };
}

async function planForNewReview(
  tx: Transaction,
  state: WorkspaceState,
  raceId: string,
  proposed?: RaceReview,
  coordinated?: { frozenAt: string; fuelingId: (index: number) => string },
) {
  let planned: RaceReview['planned'] = null;
  const plan = state.racePlans.find((p) => p.eventId === raceId);
  if (plan) {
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
      coordinated
        ? new Date(coordinated.frozenAt)
        : proposed?.planned
          ? new Date(proposed.planned.frozenAt)
          : new Date(),
      courseId,
    );
    planned.fueling.forEach((f, i) => {
      f.id = coordinated?.fuelingId(i) ?? proposed?.planned?.fueling[i]?.id ?? f.id;
    });
  }
  return planned;
}

// A separate allowlist keeps official facts, lessons and provider evidence out of feedback drafts.
export async function simulateRaceFeedback(
  tx: Transaction,
  grantId: string,
  access: GrantScope,
  command: RaceFeedbackCommand,
  expected: string,
  prior: EntityChange[] = [],
) {
  const history = historicalScope(access);
  const { raceId, values } = command;
  assert(
    history?.raceHistory?.raceFeedback?.propose && history.raceHistory.raceFeedback.read,
    'forbidden',
    'Approve feedback proposals for this race first.',
    403,
  );
  assert(
    history.includeNotes || values.limiterNote === undefined,
    'forbidden',
    'Changing private feedback requires historical notes access.',
    403,
  );
  const row = (await readRaceHistory(tx, { raceIds: [raceId] }, history, grantId)).rows[0];
  assert(row?.feedback, 'forbidden', 'Choose a race within shared feedback history.', 403);
  const baseline = row.feedback;
  assert(
    baseline.contextDigest === expected,
    'stale_context',
    'Refresh race-history and check the reported feedback again.',
    409,
  );
  const fields = (Object.keys(values) as (keyof typeof values)[]).flatMap((key) => {
    const before = baseline[key] ?? null,
      after = values[key] ?? null;
    return sameReportedAnswer(before, after) ? [] : [{ key, before, after }];
  });
  assert(fields.length, 'unchanged_feedback', 'Propose a changed answer.', 409);
  const patch = Object.fromEntries(fields.map(({ key, after }) => [key, after]));
  const state = await loadWorkspace(tx, undefined, { records: 'linked' });
  const saved = state.raceReviews.find((r) => r.eventId === raceId);
  const proposed = prior.find((c) => c.entity === 'raceReview')?.after as RaceReview | undefined;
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
              planned: await planForNewReview(tx, state, raceId, proposed),
              ...patch,
            },
          },
    ],
    { actor: 'owner' },
  );
  assert(
    result.changes.length === 1 && result.changes[0]?.entity === 'raceReview',
    'unchanged_feedback',
    'Propose a changed answer.',
    409,
  );
  return {
    ...result,
    watchSeconds: null,
    feedbackPreview: {
      raceId,
      date: row.date,
      source: baseline.source,
      revision: baseline.revision,
      fields,
      linkedWorkout: baseline.linkedWorkout,
      requiresOwnerConfirmation: true,
    },
  };
}
