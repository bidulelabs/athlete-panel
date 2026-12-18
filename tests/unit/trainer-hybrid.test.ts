import { describe, it, expect } from 'vitest';
import {
  createQuickErgPlan,
  type TrainerPlan,
} from '../../personal-plugins/trainer-control/timeline';
import {
  createSessionState,
  finishSession,
  nextSegment,
  pauseSession,
  resetSession,
  resolveActiveCommand,
  startSession,
  tickFromTelemetry,
  tickSession,
  toggleUnlimited,
} from '../../personal-plugins/trainer-control/engine';
import {
  biasAt,
  editInterval,
  extensionEnd,
  feedback,
  restoreIntervals,
  settings,
  validationError,
} from '../../personal-plugins/trainer-control/intervals';
import { summary } from '../../personal-plugins/trainer-control/ride-panels';
import { RideSamples } from '../../personal-plugins/trainer-control/recording';

function workout() {
  const plan = createQuickErgPlan(145);
  const blocks = (['recovery', 'work', 'cooldown'] as const).map((stepKind, i) => ({
    ...plan.segments[0],
    stepKind,
    id: String(i),
    startSeconds: i * 60,
    durationSeconds: 60,
    endsOnLapButton: false,
  }));
  const p: TrainerPlan = {
    ...plan,
    kind: 'workout',
    segments: blocks,
    timedTotalSeconds: 180,
    hasOpenSegments: false,
  };
  return startSession(createSessionState(p), 0);
}
describe('Hybrid ride controls', () => {
  it('holds a recovery without changing duration and keeps real elapsed time when leaving', () => {
    const s = workout();
    const held = toggleUnlimited(s, 10000);
    expect(tickSession(held, 59000).cues).toEqual([]);
    const extra = tickSession(held, 80000).state;
    expect(extra.segmentIndex).toBe(0);
    expect(extra.plan.timedTotalSeconds).toBe(180);
    expect(resolveActiveCommand(extra)).toEqual({ mode: 'erg', watts: 145 });
    const next = toggleUnlimited(extra, 80000);
    expect(next.segmentIndex).toBe(1);
    expect(next.history[0]).toMatchObject({ extraMs: 20000, ms: 80000, completed: true });
    const end = tickSession(next, 210000).state;
    expect(end.totalElapsedMs).toBe(200000);
    expect(end.endedEarly).toBe(false);
    expect(summary(end, [])).toMatchObject({ count: 3, percent: 100, extra: 20000 });
    expect(resetSession(end).plan).toEqual(s.plan);
  });
  it('restores a countdown before zero and safely completes a held last ramp', () => {
    const s = workout();
    const last = {
      ...s.plan.segments[2],
      effort: { kind: 'ramp' as const, fromWatts: 160, toWatts: 75, label: 'Cool' },
    };
    s.plan.segments[2] = last;
    const normal = toggleUnlimited(toggleUnlimited(s, 500), 1000);
    expect(tickSession(normal, 58000).cues).toEqual(['2']);
    const held = toggleUnlimited(tickSession(normal, 130000).state, 140000);
    const over = tickSession(held, 220000).state;
    expect(resolveActiveCommand(over)).toEqual({ mode: 'erg', watts: 75 });
    expect(toggleUnlimited(over, 220000)).toMatchObject({
      status: 'completed',
      endedEarly: false,
      totalElapsedMs: 220000,
    });
    expect(finishSession(over, 220000).endedEarly).toBe(false);
  });
  it('treats a skipped timed block as partial even when enough extra time was ridden', () => {
    const s = nextSegment(workout(), 5000);
    const last = tickSession(s, 100000).state;
    const extended = toggleUnlimited(last, 100000);
    expect(finishSession(extended, 250000).endedEarly).toBe(true);
  });
  it('only extends the final cool-down with recent pedalling and stops on zero or signal loss', () => {
    const s = { ...workout(), autoExtend: true };
    const active = tickFromTelemetry(s, 179000, 120).state;
    expect(tickSession(active, 180000).state.status).toBe('running');
    const more = tickFromTelemetry(active, 181000, 110).state;
    expect(extensionEnd(more)).toBe(360);
    expect(tickSession(more, 185000).state).toMatchObject({
      status: 'completed',
      totalElapsedMs: 185000,
    });
    expect(tickFromTelemetry(more, 182000, 0).state.status).toBe('completed');
    const manual = toggleUnlimited(more, 181000);
    expect(extensionEnd(manual)).toBeNull();
    expect(tickSession(manual, 500000).state.status).toBe('running');
    expect(tickSession(s, 180000).state.status).toBe('completed');
  });
  it('edits future targets, cadence and duration without sending them early or rewriting the prescription', () => {
    const s = workout();
    const d = settings(s, s.plan.segments[1]);
    const edit = editInterval(s, 1, {
      ...d,
      watts: 260,
      scale: 110,
      duration: 75,
      low: 80,
      high: 90,
    });
    expect(resolveActiveCommand(edit)).toEqual(resolveActiveCommand(s));
    expect(edit.plan.segments[2].startSeconds).toBe(135);
    expect(edit.plan.timedTotalSeconds).toBe(195);
    expect(edit.original.timedTotalSeconds).toBe(180);
    expect(restoreIntervals(edit, 'undo').plan).toEqual(s.plan);
    expect(restoreIntervals(edit, 'all').plan).toEqual(s.plan);
    const next = tickSession(edit, 64000).state;
    expect(resolveActiveCommand(next)).toEqual({ mode: 'erg', watts: 286 });
    expect(biasAt({ ...next, biasPercent: 120 }, 0)).toBe(100);
    expect(editInterval(next, 0, d)).toBe(next);
    expect(editInterval(next, 1, { ...d, duration: 2 })).toBe(next);
    expect(validationError({ ...d, low: 95, high: 80 })).toContain('cadence');
  });
  it('passes independent slope and manual resistance to the transport and releases on pause', () => {
    const s = workout(),
      d = settings(s, s.plan.segments[0]);
    const grade = editInterval(s, 0, { ...d, mode: 'slope', grade: 4.5 });
    const load = editInterval(grade, 1, { ...d, mode: 'resistance', load: 35 });
    expect(resolveActiveCommand(load)).toEqual({ mode: 'slope', gradePercent: 4.5 });
    expect(resolveActiveCommand(tickSession(load, 60000).state)).toEqual({
      mode: 'resistance',
      percent: 35,
    });
    expect(resolveActiveCommand(pauseSession(load, 61000))).toBeNull();
    expect(editInterval(s, 1, { ...d, mode: 'resistance', load: 99 })).toBe(s);
  });
  it('bounds HR+ changes, clears the feedback window on a lost reading and holds without pedalling', () => {
    let s = workout();
    s = editInterval(s, 0, { ...settings(s, s.plan.segments[0]), mode: 'hr', bpm: 145 });
    for (let second = 0; second <= 20; second++) {
      s = feedback({ ...s, pedalAt: second * 1000 }, second * 1000, 112);
      if (second < 20) expect(s.hr.watts).toBe(100);
    }
    expect(s.hr.watts).toBe(106);
    s = feedback(s, 21000, 120);
    expect(feedback(s, 22000, null).hr.samples).toHaveLength(0);
    expect(feedback(s, 25000, 110).hr.samples).toHaveLength(0);
    for (let second = 22; second <= 43; second++)
      s = feedback({ ...s, pedalAt: second * 1000 }, second * 1000, 100, 108);
    expect(s.hr.watts).toBe(108);
    expect(resolveActiveCommand(s)).toEqual({ mode: 'erg', watts: 108 });
    expect(feedback(s, 44000, null).hr.watts).toBe(108);
  });
  it('only derives normalized power from continuous measured seconds', () => {
    const s = workout(),
      samples = new RideSamples(0, null);
    for (let i = 0; i < 32; i++)
      samples.observe(
        tickSession(s, i * 1000).state,
        0,
        null,
        { watts: 200, at: i * 1000 },
        { rpm: 90, at: i * 1000 },
      );
    const end = finishSession(s, 32000);
    expect(summary(end, samples.trace).stats).toMatchObject({
      Normalized: '200 W',
      'Avg HR': '— bpm',
      'Avg cadence': '90 rpm',
    });
    expect(summary(end, samples.trace.slice(1)).stats.Normalized).toBe('— W');
  });
});
