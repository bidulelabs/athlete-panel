import type { TrainerDeviceInfo } from './transport';
import type { RideMode } from './timeline';
import type { TrainerSessionState as Ride } from './engine';
import type { IntervalSettings, TrainerPlan, TrainerSegment } from './timeline';

export const modes = { erg: 'ERG', slope: 'Slope', resistance: 'Resistance', hr: 'HR+' } as const;
export type IntervalDraft = IntervalSettings & { duration: number | null };
export const bound = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

export function settings(s: Ride, seg: TrainerSegment): IntervalDraft {
  const e = seg.effort;
  const standard: IntervalSettings = {
    mode:
      s.bailoutToSlope || e.kind === 'free' || (e.kind === 'band' && !s.bandUseErg)
        ? 'slope'
        : 'erg',
    watts: e.kind === 'band' ? e.midpointWatts : e.kind === 'free' ? s.quickWatts : e.fromWatts,
    endWatts: e.kind === 'ramp' ? e.toWatts : undefined,
    scale: 100,
    grade: s.slopePercent,
    load: 35,
    bpm: 145,
    low: 0,
    high: 0,
    hold: false,
  };
  return { ...(seg.settings ?? standard), duration: seg.durationSeconds };
}
export function validationError(d: IntervalDraft, elapsed = 0) {
  if (d.duration !== null && (!Number.isInteger(d.duration) || d.duration < 1 || d.duration > 7200))
    return 'Use a duration from 1 second to 2 hours.';
  if (d.duration !== null && !d.hold && d.duration * 1000 <= elapsed)
    return 'Choose a duration longer than the time ridden or use Next.';
  if (
    ![d.low, d.high].every((n) => Number.isInteger(n) && n >= 0 && n <= 180) ||
    d.low > d.high ||
    (!d.low && d.high)
  )
    return 'Check the cadence range. Use 0 and 0 for free cadence.';
  if (
    d.mode === 'erg' &&
    (![d.watts, d.endWatts ?? d.watts].every((n) => Number.isInteger(n) && n >= 1 && n <= 3000) ||
      !Number.isInteger(d.scale) ||
      d.scale < 50 ||
      d.scale > 150)
  )
    return 'Check target watts and interval intensity.';
  if (d.mode === 'hr' && (!Number.isInteger(d.bpm) || d.bpm < 90 || d.bpm > 180))
    return 'Use 90–180 bpm.';
  if (d.mode === 'resistance' && (!Number.isInteger(d.load) || d.load < 5 || d.load > 80))
    return 'Use 5–80% resistance.';
  if (d.mode === 'slope' && (!Number.isFinite(d.grade) || d.grade < -10 || d.grade > 20))
    return 'Use a grade from −10 to 20%.';
  return '';
}
export function targetWatts(d: IntervalDraft, bias: number, offset = 0) {
  const t = d.duration && d.duration > 1 ? bound(offset / (d.duration - 1), 0, 1) : 0;
  return Math.max(
    1,
    Math.round(((d.watts + ((d.endWatts ?? d.watts) - d.watts) * t) * d.scale * bias) / 10000),
  );
}
export function biasAt(s: Ride, i: number) {
  return s.plan.kind === 'quick'
    ? 100
    : i < s.segmentIndex
      ? (s.history[i]?.bias ?? 100)
      : s.biasPercent;
}
export function label(seg: TrainerSegment) {
  return (
    seg.stepLabel + ((seg.repetitions ?? 1) > 1 ? ' ' + seg.occurrence + '/' + seg.repetitions : '')
  );
}
export function cadence(d: IntervalSettings) {
  return d.low ? (d.low === d.high ? d.low : d.low + '–' + d.high) + ' rpm' : 'Free cadence';
}
export function brief(d: IntervalDraft, bias: number, seg?: TrainerSegment) {
  if (d.mode === 'hr') return d.bpm + ' bpm';
  if (d.mode === 'resistance') return d.load + '% load';
  if (d.mode === 'slope')
    return (
      d.grade +
      '% grade' +
      (seg?.effort.kind === 'free' && seg.id !== 'quick#1' ? ' · ' + seg.effort.label : '')
    );
  const e = seg?.effort;
  if (e?.kind === 'band' && e.midpointWatts === d.watts)
    return (
      Math.round((e.minWatts * bias * d.scale) / 10000) +
      '–' +
      Math.round((e.maxWatts * bias * d.scale) / 10000) +
      ' W'
    );
  return (
    targetWatts(d, bias) +
    (d.endWatts != null ? ' → ' + targetWatts(d, bias, d.duration ?? 0) : '') +
    ' W'
  );
}
export function withSegments(plan: TrainerPlan, segments: TrainerSegment[]) {
  let total = 0;
  const updated = segments.map((seg) => {
    const startSeconds = total;
    total += seg.durationSeconds ?? 0;
    return startSeconds === seg.startSeconds ? seg : { ...seg, startSeconds };
  });
  return { ...plan, segments: updated, timedTotalSeconds: total };
}
function changePlan(s: Ride, plan: TrainerPlan, record = true): Ride {
  const old = s.plan.segments[s.segmentIndex],
    current = plan.segments[s.segmentIndex];
  return {
    ...s,
    plan,
    undo: record ? [...s.undo.slice(-19), s.plan] : s.undo,
    ...(old === current
      ? {}
      : {
          lastCountdownSecond: null,
          hr:
            old?.settings?.mode === 'hr' && current?.settings?.mode === 'hr'
              ? { ...s.hr, samples: [] }
              : initialControl(),
        }),
  };
}
export function editInterval(s: Ride, index: number, d: IntervalDraft) {
  if (
    index < s.segmentIndex ||
    !s.plan.segments[index] ||
    s.status === 'completed' ||
    validationError(d, index === s.segmentIndex && !extensionEnd(s) ? s.segmentElapsedMs : 0)
  )
    return s;
  const { duration, ...settings } = d;
  const segments = s.plan.segments.slice();
  segments[index] = { ...segments[index]!, durationSeconds: duration, settings };
  return changePlan(s, withSegments(s.plan, segments));
}
export function restoreIntervals(s: Ride, which: number | 'undo' | 'all') {
  const plan = which === 'undo' ? s.undo.at(-1) : s.original;
  if (!plan || s.status === 'completed') return s;
  const next = withSegments(
    s.plan,
    s.plan.segments.map((seg, i) =>
      i >= s.segmentIndex && (typeof which !== 'number' || which === i) ? plan.segments[i]! : seg,
    ),
  );
  const current = next.segments[s.segmentIndex];
  if (
    current &&
    current.durationSeconds !== null &&
    !current.settings?.hold &&
    current.durationSeconds * 1000 <= s.segmentElapsedMs
  )
    return s;
  const updated = changePlan(s, next, which !== 'undo');
  return which === 'undo' ? { ...updated, undo: s.undo.slice(0, -1) } : updated;
}

export function initialControl() {
  return { watts: 100, samples: [] as { at: number; bpm: number }[], delta: 0 };
}
// One observation per second, no catch-up writes after a gap or lost signal.
export function feedback(s: Ride, at: number, bpm: number | null, limit = 350, minimum = 60): Ride {
  const target = s.plan.segments[s.segmentIndex]?.settings;
  if (target?.mode !== 'hr') return s;
  const hr = s.hr;
  if (s.status !== 'running' || bpm === null || !pedalling(s, at)) {
    return hr.samples.length ? { ...s, hr: { ...hr, samples: [], delta: 0 } } : s;
  }
  const last = hr.samples.at(-1);
  if (last && at - last.at < 1000) return s;
  const samples = last && at - last.at > 2500 ? [] : hr.samples;
  const next = [...samples, { at, bpm }];
  if (next.length < 20 || at - next[0]!.at < 20000) return { ...s, hr: { ...hr, samples: next } };
  const error = target.bpm - next.reduce((a, x) => a + x.bpm, 0) / next.length;
  const delta = Math.abs(error) < 3 ? 0 : bound(Math.round(error * 0.6), -6, 6);
  const watts = bound(hr.watts + delta, Math.max(60, minimum), Math.min(350, limit));
  return { ...s, hr: { watts, delta: watts - hr.watts, samples: [] } };
}
export function pedalling(s: Ride, now: number) {
  return s.pedalAt !== null && now >= s.pedalAt && now - s.pedalAt < 3000;
}
export function extensionEnd(s: Ride) {
  const seg = s.plan.segments[s.segmentIndex];
  if (
    !seg?.durationSeconds ||
    seg.settings?.hold ||
    !s.autoExtend ||
    seg.stepKind !== 'cooldown' ||
    s.segmentIndex !== s.plan.segments.length - 1 ||
    s.segmentElapsedMs < seg.durationSeconds * 1000
  )
    return null;
  return (
    seg.durationSeconds +
    300 * (1 + Math.floor((s.segmentElapsedMs / 1000 - seg.durationSeconds) / 300))
  );
}
export function canExtend(s: Ride, i: number, now: number) {
  return (
    s.autoExtend &&
    i === s.plan.segments.length - 1 &&
    s.plan.segments[i]?.stepKind === 'cooldown' &&
    pedalling(s, now)
  );
}
export type Visit = { ms: number; completed: boolean; extraMs: number; bias: number };
export function leaveBlock(s: Ride, i: number, ms: number, lap = false): Visit {
  const prev = s.history[i],
    d = s.plan.segments[i]!.durationSeconds;
  return {
    ms: (prev?.ms ?? 0) + ms,
    completed: !!prev?.completed || (d === null ? lap && ms > 0 : ms >= d * 1000),
    extraMs: (prev?.extraMs ?? 0) + (d ? Math.max(0, ms - d * 1000) : 0),
    bias: s.biasPercent,
  };
}
export function missedBlocks(s: Ride) {
  return (
    s.plan.kind === 'workout' &&
    s.plan.segments.some((_, i) => i < s.segmentIndex && !s.history[i]?.completed)
  );
}

export function supportsMode(device: TrainerDeviceInfo | null, m: RideMode) {
  if (!device) return true;
  switch (m) {
    case 'erg':
      return device.powerTargetSupported;
    case 'slope':
      return device.simulationSupported || !!device.features?.resistanceTargetSupported;
    case 'resistance':
      return (
        !!device.features?.resistanceTargetSupported &&
        !!device.resistanceRange &&
        device.resistanceRange.maxLevel > device.resistanceRange.minLevel
      );
    case 'hr':
      return (
        device.powerTargetSupported &&
        device.powerRange.minWatts <= 100 &&
        device.powerRange.maxWatts >= 100
      );
  }
}
