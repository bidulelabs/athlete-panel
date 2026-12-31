import type { Activity, AppleHeartReview } from '@athlete-panel/contracts';
import { digest } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { visibleRaceActivities } from '../activity-records/public/server';
import { reviewSeries } from './heart-quality';
import { namedSource } from './workout-copies';

export type ReviewWindow = {
  workout_uuid: string;
  activity_id: string;
  recording_source: string | null;
  started_at: Date;
  ended_at: Date;
  sport: string;
  eligible: boolean;
  heart_decision: string | null;
  heart_revision: string;
  mean_per_second: boolean;
  reviewed_writer: string | null;
};

// The importer, reminders and workout detail use the same eligibility checks.
// The caller joins the window (w), import (i) and workout source (source).
export function reviewWindowFields(tx: Transaction) {
  return tx`w.workout_uuid, w.recording_source, w.started_at, w.ended_at, i.activity_id, w.heart_decision, w.heart_revision, w.reviewed_writer, w.mean_per_second, w.sport,
      not i.deleted and i.issues='{}' and i.recording_source=w.recording_source
      and source.excluded is false and w.sport in ('running','cycling','walking','hiking')
      and not exists (
        select from apple_health.workout_windows other
        where other.workout_uuid<>w.workout_uuid
          and tstzrange(other.started_at,other.ended_at,'[)') && tstzrange(w.started_at,w.ended_at,'[)')
      ) and not exists (
        select from apple_health.heart_rate_samples s
        where s.workout_uuid=w.workout_uuid and s.recording_source=w.recording_source
      ) as eligible`;
}

type Evidence = { review: AppleHeartReview; key?: string; ids: string[] };
const unavailable: Evidence = { review: { status: 'unavailable' }, ids: [] };

export async function assessHeartReview(
  tx: Transaction,
  w: ReviewWindow,
  stamp?: string,
): Promise<Evidence> {
  const [activity] = await visibleRaceActivities(tx, [w.activity_id]);
  if (!matchesActivity(w, activity)) return unavailable;
  if (!w.reviewed_writer) {
    const [attached] = await tx<{ n: number }[]>`select count(*)::int as n
      from apple_health.heart_rate_samples where workout_uuid=${w.workout_uuid}`;
    if (attached?.n) return { review: { status: 'attached', count: attached.n }, ids: [] };
  }
  return evaluateEvidence(w, activity, await reviewSamples(tx, w), stamp);
}

function matchesActivity(w: ReviewWindow, activity: Activity | undefined): activity is Activity {
  return (
    activity?.provider === 'apple-health' &&
    activity.appleHealth?.recordingSource === w.recording_source
  );
}

function reviewSamples(tx: Transaction, w: ReviewWindow) {
  return tx<Sample[]>`
    select s.uuid, s.recording_source as writer, s.started_at,s.ended_at,s.bpm,
      s.workout_uuid is not null as attached, s.received_at+interval '48 hours' as expires
    from apple_health.heart_rate_samples s
    left join apple_health.sources src on src.name=s.recording_source
    where (s.workout_uuid=${w.workout_uuid} or
      (s.workout_uuid is null and s.received_at>now()-interval '48 hours'))
      and s.started_at>=${w.started_at} and s.started_at<${w.ended_at} and s.ended_at<=${w.ended_at}
      and src.excluded is not true
    order by s.started_at,s.bpm,s.uuid limit 200001`;
}

type Sample = {
  uuid: string;
  writer: string;
  started_at: Date;
  ended_at: Date;
  bpm: number;
  attached: boolean;
  expires: Date;
};

function reviewCandidates(w: ReviewWindow, activity: Activity, samples: Sample[]) {
  if (!samples.length || !namedSource(w.recording_source)) return unavailable;
  const groups = new Map<string, Sample[]>();
  let earliest = Infinity;
  for (const s of samples) {
    const group = groups.get(s.writer) ?? [];
    group.push(s);
    groups.set(s.writer, group);
    if (!s.attached) earliest = Math.min(earliest, s.expires.getTime());
  }
  const expiresAt = Number.isFinite(earliest) ? new Date(earliest).toISOString() : null;
  const blocked = (reason: 'overlap' | 'multiple' | 'quality'): Evidence => ({
    review: { status: 'blocked', reason, expiresAt },
    ids: [],
  });
  if (!w.eligible) return blocked('overlap');
  if (groups.has(w.recording_source)) return blocked('quality');
  if (groups.size > 10 || samples.length > 200000) return blocked('multiple');

  // Reminders need the same quality checks as an owner preview, but no
  // identities or decision stamps have to be assembled for the status page.
  const candidates = [];
  for (const [writer, selected] of groups) {
    const quality = writerQuality(w, activity, writer, selected);
    if (quality) candidates.push({ writer, selected, quality });
  }
  if (!candidates.length) return blocked('quality');
  return { groups, expiresAt, candidates };
}

function evaluateEvidence(
  w: ReviewWindow,
  activity: Activity,
  samples: Sample[],
  stamp?: string,
): Evidence {
  const result = reviewCandidates(w, activity, samples);
  if ('review' in result) return result;
  const { groups, expiresAt, candidates } = result;
  const preview = digest(
    JSON.stringify([
      activity.revision,
      w.heart_decision,
      w.heart_revision,
      samples.map((s) => [s.uuid, s.writer, s.expires]),
    ]),
  );
  const choices = [];
  for (const { writer, selected, quality } of candidates) {
    const others = Array.from(groups, ([name, rows]) => ({
      writer: name,
      count: rows.length,
    })).filter((o) => o.writer !== writer);
    const evidence = makeEvidence(w, activity, preview, selected, quality, others);
    if (w.reviewed_writer || evidence.review.stamp === stamp) return evidence;
    choices.push({ ...evidence, review: { ...evidence.review, status: 'pending' as const } });
  }
  if (choices.length > 1 && expiresAt)
    return {
      review: { status: 'ambiguous', choices: choices.map((c) => c.review), expiresAt },
      ids: [],
    };
  return choices[0]!;
}

function writerQuality(w: ReviewWindow, activity: Activity, writer: string, selected: Sample[]) {
  if (
    selected.length < 10 ||
    selected.length > 100000 ||
    !namedSource(writer) ||
    (w.reviewed_writer && w.reviewed_writer !== writer) ||
    selected.some((s) => s.attached !== !!w.reviewed_writer)
  )
    return;
  const start = w.started_at.getTime();
  return reviewSeries(
    selected.map((s) => ({
      elapsedSeconds: (s.started_at.getTime() - start) / 1000,
      bpm: s.bpm,
    })),
    (w.ended_at.getTime() - start) / 1000,
    activity.averageHeartRateBpm,
    selected.every(
      (s) => s.started_at.getTime() % 1000 === 0 && s.started_at.getTime() === s.ended_at.getTime(),
    ),
  );
}

function makeEvidence(
  w: ReviewWindow,
  activity: Activity,
  preview: string,
  selected: Sample[],
  quality: NonNullable<ReturnType<typeof reviewSeries>>,
  others: { writer: string; count: number }[],
) {
  const writer = selected[0]!.writer;
  const count = selected.length;
  const key = digest(
    JSON.stringify([
      w.workout_uuid,
      w.activity_id,
      w.recording_source,
      w.sport,
      w.started_at,
      w.ended_at,
      activity.averageHeartRateBpm,
      writer,
      quality.perSecond,
      selected.map((s) => [s.uuid, s.started_at, s.ended_at, s.bpm]),
    ]),
  );
  // The durable choice binds the selected series. The single-use preview
  // also covers other writers, receipt times and the current decision revision.
  const stamp = digest(JSON.stringify([key, preview]));
  const expiry = selected.reduce((min, s) => Math.min(min, s.expires.getTime()), Infinity);
  return {
    key,
    ids: selected.map((s) => s.uuid),
    review: {
      status: w.reviewed_writer ? (w.heart_decision ? 'reviewed' : 'automatic') : 'pending',
      writer,
      count,
      otherSources: others,
      ...quality,
      expiresAt: w.reviewed_writer ? null : new Date(expiry).toISOString(),
      stamp,
    },
  } satisfies Evidence;
}

const reminderLimit = 10;
type PendingWindow = ReviewWindow & { receipt_cursor: string };

// Keep PostgreSQL's full receipt precision for the next page. A late import
// can change the set between queries, so an offset could skip a workout.
function pendingWindows(tx: Transaction, after?: PendingWindow) {
  return tx<PendingWindow[]>`
    with pending as (
      select w.workout_uuid,min(s.received_at) as first_receipt
      from apple_health.heart_rate_samples s
      join apple_health.workout_windows w on tstzrange(w.started_at,w.ended_at,'[)') @> s.started_at
        and s.ended_at<=w.ended_at
      where s.workout_uuid is null and s.received_at>now()-interval '48 hours'
        and w.heart_decision is null and w.reviewed_writer is null
        and not exists (select from apple_health.heart_rate_samples a where a.workout_uuid=w.workout_uuid)
      group by w.workout_uuid having count(*) between 10 and 200000
    ), candidates as (
      select ${reviewWindowFields(tx)},pending.first_receipt
      from pending join apple_health.workout_windows w using (workout_uuid)
      join apple_health.workouts i on i.uuid=w.workout_uuid
      join apple_health.sources source on source.name=w.recording_source
    )
    select c.*,c.first_receipt::text as receipt_cursor from candidates c
    where c.eligible
      ${
        after
          ? tx`and (c.first_receipt,c.started_at,c.workout_uuid)>
        (${after.receipt_cursor}::timestamptz,${after.started_at},${after.workout_uuid}::uuid)`
          : tx``
      }
    order by c.first_receipt,c.started_at,c.workout_uuid limit ${reminderLimit}`;
}

// Fill the list with actionable choices only. Check visibility in batches
// and evaluate one bounded series at a time, in earliest-expiry order.
export async function pendingHeartReviews(tx: Transaction) {
  const reminders: { activityId: string; startedAt: string; expiresAt: string }[] = [];
  let after: PendingWindow | undefined;
  do {
    const rows = await pendingWindows(tx, after);
    const activities = await visibleRaceActivities(
      tx,
      rows.map((r) => r.activity_id),
    );
    const visible = new Map(activities.map((a) => [a.id, a]));
    for (const w of rows) {
      const activity = visible.get(w.activity_id);
      if (!matchesActivity(w, activity)) continue;
      const result = reviewCandidates(w, activity, await reviewSamples(tx, w));
      if ('review' in result || !result.expiresAt) continue;
      reminders.push({
        activityId: w.activity_id,
        startedAt: w.started_at.toISOString(),
        expiresAt: result.expiresAt,
      });
      if (reminders.length === reminderLimit) return reminders;
    }
    after = rows.length === reminderLimit ? rows.at(-1) : undefined;
  } while (after);
  return reminders;
}
