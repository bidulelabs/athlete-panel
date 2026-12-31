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

type Evidence = { review: AppleHeartReview; key?: string; ids: string[] };
const unavailable: Evidence = { review: { status: 'unavailable' }, ids: [] };

export async function assessHeartReview(
  tx: Transaction,
  w: ReviewWindow,
  stamp?: string,
): Promise<Evidence> {
  const [activity] = await visibleRaceActivities(tx, [w.activity_id]);
  if (
    activity?.provider !== 'apple-health' ||
    activity.appleHealth?.recordingSource !== w.recording_source
  )
    return unavailable;
  if (!w.reviewed_writer) {
    const [attached] = await tx<{ n: number }[]>`select count(*)::int as n
      from apple_health.heart_rate_samples where workout_uuid=${w.workout_uuid}`;
    if (attached?.n) return { review: { status: 'attached', count: attached.n }, ids: [] };
  }
  const samples = await tx<Sample[]>`
    select s.uuid, s.recording_source as writer, s.started_at,s.ended_at,s.bpm,
      s.workout_uuid is not null as attached, s.received_at+interval '48 hours' as expires
    from apple_health.heart_rate_samples s
    left join apple_health.sources src on src.name=s.recording_source
    where (s.workout_uuid=${w.workout_uuid} or
      (s.workout_uuid is null and s.received_at>now()-interval '48 hours'))
      and s.started_at>=${w.started_at} and s.started_at<${w.ended_at} and s.ended_at<=${w.ended_at}
      and src.excluded is not true
    order by s.started_at,s.bpm,s.uuid limit 200001`;
  return evaluateEvidence(w, activity, samples, stamp);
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

function evaluateEvidence(
  w: ReviewWindow,
  activity: Activity,
  samples: Sample[],
  stamp?: string,
): Evidence {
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

  // Evaluate writers independently. No default choice and no combination of
  // measurements from different writers, even when both match the summary.
  const preview = digest(
    JSON.stringify([
      activity.revision,
      w.heart_decision,
      w.heart_revision,
      samples.map((s) => [s.uuid, s.writer, s.expires]),
    ]),
  );
  const choices = [];
  for (const [writer, selected] of groups) {
    const quality = writerQuality(w, activity, writer, selected);
    if (!quality) continue;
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
  return choices[0] ?? blocked('quality');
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

// A small owner-only reminder list. Never retain a list of ambient devices
// or create workout source permissions when a heart-only batch arrives.
export async function pendingHeartReviews(tx: Transaction) {
  const rows = await tx<{ activity_id: string; started_at: Date; expires: Date }[]>`
    select i.activity_id,w.started_at,min(s.received_at)+interval '48 hours' as expires
    from apple_health.heart_rate_samples s
    join apple_health.workout_windows w on tstzrange(w.started_at,w.ended_at,'[)') @> s.started_at
      and s.ended_at<=w.ended_at
    join apple_health.workouts i on i.uuid=w.workout_uuid
    join apple_health.sources src on src.name=w.recording_source and not src.excluded
    where s.workout_uuid is null and s.received_at>now()-interval '48 hours'
      and w.heart_decision is null and not i.deleted and w.sport in ('running','cycling','walking','hiking')
      and not exists (select from apple_health.heart_rate_samples a where a.workout_uuid=w.workout_uuid)
      and not exists (select from apple_health.workout_windows other where other.workout_uuid<>w.workout_uuid
        and tstzrange(other.started_at,other.ended_at,'[)') && tstzrange(w.started_at,w.ended_at,'[)'))
    group by i.activity_id,w.started_at having count(*)>=10 order by expires,w.started_at limit 10`;
  const visible = new Set(
    (
      await visibleRaceActivities(
        tx,
        rows.map((r) => r.activity_id),
      )
    ).map((a) => a.id),
  );
  return rows
    .filter((r) => visible.has(r.activity_id))
    .map((r) => ({
      activityId: r.activity_id,
      startedAt: r.started_at.toISOString(),
      expiresAt: r.expires.toISOString(),
    }));
}
