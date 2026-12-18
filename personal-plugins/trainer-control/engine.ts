import {
  canExtend,
  initialControl,
  leaveBlock,
  missedBlocks,
  targetWatts,
  editInterval,
  settings,
  type Visit,
} from './intervals';
import {
  DEFAULT_QUICK_ERG_WATTS,
  DEFAULT_SLOPE_PERCENT,
  createQuickErgPlan,
  resolveSegmentTarget,
  type TrainerPlan,
  type TrainerSegment,
  type TrainerTargetCommand,
} from './timeline';

export type SessionStatus = 'idle' | 'waitingForPower' | 'running' | 'paused' | 'completed';
export type AudioCue = '3' | '2' | '1' | 'change' | 'complete';

export type TrainerSessionState = {
  plan: TrainerPlan;
  original: TrainerPlan;
  history: Record<number, Visit>;
  undo: TrainerPlan[];
  autoExtend: boolean;
  pedalAt: number | null;
  hr: ReturnType<typeof initialControl>;
  status: SessionStatus;
  endedEarly?: boolean;
  segmentIndex: number;
  segmentElapsedMs: number;
  totalElapsedMs: number;
  lastTickMs: number | null;
  biasPercent: number;
  bailoutToSlope: boolean;
  /** Default true (ERG-first / Zwift Cog friendly) so watt-range blocks hold ERG midpoint unless switched to Slope. */
  bandUseErg: boolean;
  slopePercent: number;
  quickMode: 'erg' | 'slope';
  quickWatts: number;
  lastCountdownSecond: number | null;
};

export const MIN_BIAS_PERCENT = 50;
export const MAX_BIAS_PERCENT = 150;
export const MIN_SLOPE_PERCENT = -10;
export const MAX_SLOPE_PERCENT = 20;
export const MIN_QUICK_WATTS = 20;
export const MAX_QUICK_WATTS = 2000;

export function createSessionState(
  plan: TrainerPlan,
  options: { quickWatts?: number; quickMode?: 'erg' | 'slope'; bandUseErg?: boolean } = {},
): TrainerSessionState {
  const quickWatts = clampInt(
    options.quickWatts ?? DEFAULT_QUICK_ERG_WATTS,
    MIN_QUICK_WATTS,
    MAX_QUICK_WATTS,
  );
  const quickMode = options.quickMode ?? 'erg';
  const bandUseErg = options.bandUseErg ?? true;
  return {
    plan,
    original: plan,
    history: {},
    undo: [],
    autoExtend: false,
    pedalAt: null,
    hr: initialControl(),
    endedEarly: false,
    status: 'idle',
    segmentIndex: 0,
    segmentElapsedMs: 0,
    totalElapsedMs: 0,
    lastTickMs: null,
    biasPercent: 100,
    bailoutToSlope: false,
    bandUseErg,
    slopePercent: DEFAULT_SLOPE_PERCENT,
    quickMode,
    quickWatts,
    lastCountdownSecond: null,
  };
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampSlope(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Math.max(MIN_SLOPE_PERCENT, Math.min(MAX_SLOPE_PERCENT, rounded));
}

export function currentSegment(state: TrainerSessionState): TrainerSegment | null {
  return state.plan.segments[state.segmentIndex] ?? null;
}

export function nextUpcomingSegment(state: TrainerSessionState): TrainerSegment | null {
  return state.plan.segments[state.segmentIndex + 1] ?? null;
}

export function isSessionActive(state: TrainerSessionState): boolean {
  return state.status === 'waitingForPower' || state.status === 'running';
}

export function startSession(
  state: TrainerSessionState,
  nowMs: number,
  timing: 'immediate' | 'onPower' = 'immediate',
): TrainerSessionState {
  if (!state.plan.segments.length || isSessionActive(state)) return state;
  const ready = state.status === 'completed' ? resetSession(state) : state;
  // Pausing before the first pedal stroke must not bypass the wait on Resume.
  const waitForPower = timing === 'onPower' && ready.totalElapsedMs === 0;
  return {
    ...ready,
    status: waitForPower ? 'waitingForPower' : 'running',
    lastTickMs: waitForPower ? null : nowMs,
  };
}

export function pauseSession(state: TrainerSessionState, nowMs: number): TrainerSessionState {
  if (state.status === 'waitingForPower') return { ...state, status: 'paused' };
  if (state.status !== 'running') return state;
  const { state: advanced } = tickSession(state, nowMs);
  if (advanced.status !== 'running') return advanced;
  return {
    ...advanced,
    pedalAt: null,
    hr: { ...advanced.hr, samples: [], delta: 0 },
    status: 'paused',
    lastTickMs: null,
  };
}

export function finishSession(state: TrainerSessionState, nowMs: number): TrainerSessionState {
  const end = pauseSession(state, nowMs);
  if (end.status !== 'paused' || !end.totalElapsedMs) return end;
  return {
    ...end,
    status: 'completed',
    endedEarly:
      end.plan.kind === 'workout' &&
      (missedBlocks(end) ||
        end.segmentIndex + 1 !== end.plan.segments.length ||
        !leaveBlock(end, end.segmentIndex, end.segmentElapsedMs, false).completed),
    lastCountdownSecond: null,
  };
}

export function resetSession(state: TrainerSessionState): TrainerSessionState {
  return {
    ...state,
    plan: state.original,
    history: {},
    undo: [],
    hr: initialControl(),
    pedalAt: null,
    endedEarly: false,
    status: 'idle',
    segmentIndex: 0,
    segmentElapsedMs: 0,
    totalElapsedMs: 0,
    lastTickMs: null,
    lastCountdownSecond: null,
  };
}

/** A new power sample can start the clock. Later notifications supplement the foreground timer. */
export function tickFromTelemetry(
  state: TrainerSessionState,
  nowMs: number,
  powerSampleWatts: number | null,
): { state: TrainerSessionState; cues: AudioCue[] } {
  if (powerSampleWatts !== null && isSessionActive(state))
    state = { ...state, pedalAt: powerSampleWatts > 0 ? nowMs : null };
  if (state.status === 'waitingForPower' && powerSampleWatts !== null && powerSampleWatts > 0) {
    return { state: { ...state, status: 'running', lastTickMs: nowMs }, cues: [] };
  }
  if (state.lastTickMs !== null && nowMs - state.lastTickMs < 200) {
    return { state, cues: [] };
  }
  return tickSession(state, nowMs);
}

/**
 * Advance wall-clock timers cleanly across background tab throttling or multi-segment jumps.
 * Emits 3-2-1 audio cues before timed transitions and 'change' / 'complete' on transitions.
 */
export function tickSession(
  state: TrainerSessionState,
  nowMs: number,
): { state: TrainerSessionState; cues: AudioCue[] } {
  if (state.status !== 'running') {
    return { state, cues: [] };
  }
  const previousMs = state.lastTickMs ?? nowMs;
  const deltaMs = Math.max(0, nowMs - previousMs);
  if (deltaMs === 0) {
    return { state: { ...state, lastTickMs: nowMs }, cues: [] };
  }

  const cues: AudioCue[] = [];
  let history = state.history;
  let segmentIndex = state.segmentIndex;
  let segmentElapsedMs = state.segmentElapsedMs + deltaMs;
  let totalElapsedMs = state.totalElapsedMs + deltaMs;
  let lastCountdownSecond = state.lastCountdownSecond;
  let status: SessionStatus = state.status;

  while (status === 'running') {
    const seg = state.plan.segments[segmentIndex];
    if (!seg) {
      status = 'completed';
      cues.push('complete');
      break;
    }
    if (seg.durationSeconds === null) {
      // Open / lap-button / Quick ERG segment runs indefinitely until Next or Pause.
      break;
    }
    const segDurationMs = seg.durationSeconds * 1000;
    if (seg.settings?.hold || canExtend(state, segmentIndex, nowMs)) break;
    // Do not lose time that has already been ridden during a cool-down extension.
    const endingExtension =
      segmentIndex === state.segmentIndex && state.segmentElapsedMs >= segDurationMs;
    if (segmentElapsedMs < segDurationMs) {
      const remainingSeconds = Math.ceil((segDurationMs - segmentElapsedMs) / 1000);
      if (
        remainingSeconds >= 1 &&
        remainingSeconds <= 3 &&
        remainingSeconds !== lastCountdownSecond
      ) {
        lastCountdownSecond = remainingSeconds;
        cues.push(String(remainingSeconds) as '3' | '2' | '1');
      }
      break;
    }

    const overflowMs = segmentElapsedMs - segDurationMs;
    if (segmentIndex + 1 >= state.plan.segments.length) {
      // Clamp total elapsed to the exact end of the final segment.
      if (!endingExtension) {
        totalElapsedMs = Math.max(0, totalElapsedMs - overflowMs);
        segmentElapsedMs = segDurationMs;
      }
      status = 'completed';
      lastCountdownSecond = null;
      cues.push('complete');
      break;
    }

    if (history === state.history) history = { ...history };
    history[segmentIndex] = leaveBlock(state, segmentIndex, segDurationMs);
    segmentIndex += 1;
    segmentElapsedMs = overflowMs;
    lastCountdownSecond = null;
    cues.push('change');
  }

  return {
    state: {
      ...state,
      status,
      history,
      ...(segmentIndex !== state.segmentIndex ? { undo: [], hr: initialControl() } : {}),
      endedEarly:
        status === 'completed'
          ? missedBlocks({ ...state, history, segmentIndex })
          : state.endedEarly,
      segmentIndex,
      segmentElapsedMs,
      totalElapsedMs,
      lastTickMs: status === 'running' ? nowMs : null,
      lastCountdownSecond,
    },
    cues,
  };
}

export function nextSegment(state: TrainerSessionState, nowMs: number): TrainerSessionState {
  if (state.plan.kind === 'quick' || state.status === 'completed' || !state.plan.segments.length)
    return state;
  if (state.segmentIndex + 1 >= state.plan.segments.length) {
    const end = finishSession(state, nowMs);
    return currentSegment(end)?.durationSeconds === null && end.segmentElapsedMs > 0
      ? { ...end, endedEarly: missedBlocks(end) }
      : end;
  }
  return jumpToSegment(state, state.segmentIndex + 1, nowMs);
}
export function previousSegment(state: TrainerSessionState, nowMs: number): TrainerSessionState {
  return jumpToSegment(
    state,
    state.segmentElapsedMs > 3000 ? state.segmentIndex : Math.max(0, state.segmentIndex - 1),
    nowMs,
  );
}
export function jumpToSegment(
  state: TrainerSessionState,
  index: number,
  nowMs: number,
): TrainerSessionState {
  if (!state.plan.segments[index] || state.status === 'completed') return state;
  const s = tickSession(state, nowMs).state;
  if (s.status === 'completed' || s.segmentIndex !== state.segmentIndex) return s;
  const history = {
    ...s.history,
    [s.segmentIndex]: leaveBlock(
      s,
      s.segmentIndex,
      s.segmentElapsedMs,
      index === s.segmentIndex + 1,
    ),
  };
  return {
    ...s,
    history,
    segmentIndex: index,
    segmentElapsedMs: 0,
    hr: initialControl(),
    undo: [],
    lastCountdownSecond: null,
  };
}
export function toggleUnlimited(state: TrainerSessionState, now: number): TrainerSessionState {
  const s = tickSession(state, now).state;
  const seg = currentSegment(s);
  if (
    !seg ||
    s.segmentIndex !== state.segmentIndex ||
    s.status === 'completed' ||
    s.plan.kind === 'quick'
  )
    return s;
  const d = settings(s, seg);
  if (d.duration === null || (d.hold && s.segmentElapsedMs >= d.duration * 1000))
    return nextSegment(s, now);
  return editInterval(s, s.segmentIndex, { ...d, hold: !d.hold });
}
export function adjustBias(state: TrainerSessionState, deltaPercent: number): TrainerSessionState {
  return {
    ...state,
    biasPercent: clampInt(state.biasPercent + deltaPercent, MIN_BIAS_PERCENT, MAX_BIAS_PERCENT),
  };
}

export function resetBias(state: TrainerSessionState): TrainerSessionState {
  return { ...state, biasPercent: 100 };
}

export function toggleBailout(state: TrainerSessionState): TrainerSessionState {
  return { ...state, bailoutToSlope: !state.bailoutToSlope };
}

export function setBailout(state: TrainerSessionState, bailout: boolean): TrainerSessionState {
  return { ...state, bailoutToSlope: bailout };
}

export function toggleBandErg(state: TrainerSessionState): TrainerSessionState {
  return { ...state, bandUseErg: !state.bandUseErg };
}

export function setBandUseErg(state: TrainerSessionState, useErg: boolean): TrainerSessionState {
  return { ...state, bandUseErg: useErg, bailoutToSlope: useErg ? false : state.bailoutToSlope };
}

export function adjustSlope(state: TrainerSessionState, deltaPercent: number): TrainerSessionState {
  return { ...state, slopePercent: clampSlope(state.slopePercent + deltaPercent) };
}

export function setSlope(state: TrainerSessionState, gradePercent: number): TrainerSessionState {
  return { ...state, slopePercent: clampSlope(gradePercent) };
}

/** Switch the active resistance mode explicitly for the Mode-First ERG / Slope switcher. */
export function selectResistanceMode(
  state: TrainerSessionState,
  mode: 'erg' | 'slope',
): TrainerSessionState {
  if (state.plan.kind === 'quick') {
    return setQuickMode(state, mode);
  }
  const seg = currentSegment(state);
  if (seg?.effort.kind === 'band') {
    return {
      ...state,
      bandUseErg: mode === 'erg',
      bailoutToSlope: false,
    };
  }
  if (seg?.effort.kind === 'free') {
    return state;
  }
  return {
    ...state,
    bailoutToSlope: mode === 'slope',
  };
}

export function setQuickMode(
  state: TrainerSessionState,
  mode: 'erg' | 'slope',
): TrainerSessionState {
  if (state.plan.kind !== 'quick') {
    return { ...state, bailoutToSlope: mode === 'slope' };
  }
  return {
    ...state,
    quickMode: mode,
    bailoutToSlope: false,
    plan: createQuickErgPlan(state.quickWatts, mode),
  };
}

export function adjustQuickWatts(
  state: TrainerSessionState,
  deltaWatts: number,
): TrainerSessionState {
  const nextWatts = clampInt(state.quickWatts + deltaWatts, MIN_QUICK_WATTS, MAX_QUICK_WATTS);
  if (state.plan.kind !== 'quick') {
    return { ...state, quickWatts: nextWatts };
  }
  return {
    ...state,
    quickWatts: nextWatts,
    quickMode: 'erg',
    bailoutToSlope: false,
    plan: createQuickErgPlan(nextWatts, 'erg'),
  };
}

/**
 * Resolve the active FTMS command for the current session state.
 * Apply the initial load while waiting for power so paused trainers can resume reporting.
 * Returns null when idle, paused, or completed so the caller releases flywheel load.
 */
export type RideCommand = TrainerTargetCommand | { mode: 'resistance'; percent: number };
export function resolveActiveCommand(state: TrainerSessionState): RideCommand | null {
  if (!isSessionActive(state)) return null;
  const seg = currentSegment(state);
  if (!seg) return null;
  if (seg.settings) {
    const d = settings(state, seg);
    if (d.mode === 'hr') return { mode: 'erg', watts: state.hr.watts };
    if (d.mode === 'resistance') return { mode: 'resistance', percent: d.load };
    if (d.mode === 'slope') return { mode: 'slope', gradePercent: d.grade };
    return {
      mode: 'erg',
      watts: targetWatts(
        d,
        state.plan.kind === 'quick' ? 100 : state.biasPercent,
        state.segmentElapsedMs / 1000,
      ),
    };
  }
  if (state.plan.kind === 'quick') {
    if (state.quickMode === 'slope' || state.bailoutToSlope) {
      return { mode: 'slope', gradePercent: state.slopePercent };
    }
    const watts = Math.max(1, Math.round(state.quickWatts * (state.biasPercent / 100)));
    return { mode: 'erg', watts };
  }
  return resolveSegmentTarget(seg, state.segmentElapsedMs / 1000, {
    biasPercent: state.biasPercent,
    bailoutToSlope: state.bailoutToSlope,
    bandUseErg: state.bandUseErg,
    slopePercent: state.slopePercent,
  });
}

/** Compute the effective timeline cursor in seconds across timed segments for SVG rendering. */
export function plannedCursorSeconds(state: TrainerSessionState): number {
  const seg = currentSegment(state);
  if (!seg) return state.plan.timedTotalSeconds;
  if (seg.durationSeconds === null) return seg.startSeconds;
  return Math.min(
    state.plan.timedTotalSeconds,
    seg.startSeconds + Math.min(seg.durationSeconds, state.segmentElapsedMs / 1000),
  );
}

/** Rolling 3-second power smoother for calm, readable live ERG telemetry. */
export class RollingPowerWindow {
  private readonly samples: Array<{ timestampMs: number; watts: number }> = [];

  constructor(private readonly windowMs = 3000) {}

  push(watts: number, timestampMs: number): number {
    this.samples.push({ timestampMs, watts });
    this.prune(timestampMs);
    return this.average(timestampMs) ?? watts;
  }

  average(nowMs: number): number | null {
    this.prune(nowMs);
    if (!this.samples.length) return null;
    const sum = this.samples.reduce((acc, sample) => acc + sample.watts, 0);
    return Math.round(sum / this.samples.length);
  }

  clear(): void {
    this.samples.length = 0;
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    while (this.samples.length > 0 && (this.samples[0]?.timestampMs ?? 0) < cutoff) {
      this.samples.shift();
    }
  }
}
