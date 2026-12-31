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
  reviewed_writer: string | null;
};

type Evidence = { review: AppleHeartReview; key?: string; ids: string[] };
const unavailable: Evidence = { review: { status: 'unavailable' }, ids: [] };

export async function assessHeartReview(tx: Transaction, w: ReviewWindow): Promise<Evidence> {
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
    order by s.started_at,s.bpm,s.uuid limit 100010`;
  return evaluateEvidence(w, activity, samples);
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

function evaluateEvidence(w: ReviewWindow, activity: Activity, samples: Sample[]): Evidence {
  if (!samples.length || !namedSource(w.recording_source)) return unavailable;
  const counts = new Map<string, number>();
  let earliest = Infinity;
  for (const s of samples) {
    counts.set(s.writer, (counts.get(s.writer) ?? 0) + 1);
    earliest = Math.min(earliest, s.expires.getTime());
  }
  const blocked = (reason: 'overlap' | 'multiple' | 'quality'): Evidence => ({
    review: { status: 'blocked', reason, expiresAt: new Date(earliest).toISOString() },
    ids: [],
  });
  if (!w.eligible) return blocked('overlap');
  // Fewer than ten other points cannot form even one alternate series.
  // Never pick the largest of two substantial streams.
  const [writer, count] = [...counts].sort((a, b) => b[1] - a[1])[0]!;
  const otherCount = samples.length - count;
  if (otherCount >= 10) return blocked('multiple');
  if (
    count < 10 ||
    count > 100000 ||
    !namedSource(writer) ||
    counts.has(w.recording_source) ||
    (w.reviewed_writer && w.reviewed_writer !== writer)
  )
    return blocked('quality');
  const selected = samples.filter((s) => s.writer === writer);
  if (selected.some((s) => s.attached !== !!w.reviewed_writer)) return blocked('quality');
  const start = w.started_at.getTime();
  const values = selected.map((s) => ({
    elapsedSeconds: (s.started_at.getTime() - start) / 1000,
    bpm: s.bpm,
  }));
  const quality = reviewSeries(
    values,
    (w.ended_at.getTime() - start) / 1000,
    activity.averageHeartRateBpm,
    selected.every(
      (s) => s.started_at.getTime() % 1000 === 0 && s.started_at.getTime() === s.ended_at.getTime(),
    ),
  );
  if (!quality) return blocked('quality');
  counts.delete(writer);
  return makeEvidence(w, activity, samples, selected, quality, counts);
}

function makeEvidence(
  w: ReviewWindow,
  activity: Activity,
  samples: Sample[],
  selected: Sample[],
  quality: NonNullable<ReturnType<typeof reviewSeries>>,
  others: Map<string, number>,
): Evidence {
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
  // The approval survives sparse incidental uploads. The preview also binds
  // the current activity revision, other writers and receipt information.
  const stamp = digest(
    JSON.stringify([
      key,
      activity.revision,
      w.heart_decision,
      samples.map((s) => [s.uuid, s.expires]),
    ]),
  );
  const expiry = selected.reduce((min, s) => Math.min(min, s.expires.getTime()), Infinity);
  return {
    key,
    ids: selected.map((s) => s.uuid),
    review: {
      status: w.reviewed_writer ? 'reviewed' : 'pending',
      writer,
      count,
      otherSources: Array.from(others, ([writer, count]) => ({ writer, count })),
      ...quality,
      expiresAt: w.reviewed_writer ? null : new Date(expiry).toISOString(),
      stamp,
    },
  };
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
      and not i.deleted and w.sport in ('running','cycling','walking','hiking')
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
