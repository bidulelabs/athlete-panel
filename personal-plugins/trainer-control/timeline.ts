import {
  isRest,
  validSportSelection,
  type Workout,
  type WorkoutIssue,
  type WorkoutPrescription,
  type WorkoutStep,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { effectiveDate } from '../../plugins/training/public/shared';

const STEP_NAMES = {
  warmup: 'Warm-up',
  work: 'Work',
  recovery: 'Recovery',
  cooldown: 'Cool-down',
} as const;

const PROFILE_LINK = { href: '/settings?tab=profile', label: 'Settings → Profile & zones' };
const MAX_SEGMENTS = 2000;

export const DEFAULT_SLOPE_PERCENT = 0.5;
export const DEFAULT_QUICK_ERG_WATTS = 150;

type IntervalStep = Exclude<WorkoutStep, { kind: 'repeat' }>;

export type TrainerEffort =
  | {
      kind: 'erg';
      fromWatts: number;
      toWatts: number;
      label: string;
      percentLabel?: string;
    }
  | {
      kind: 'ramp';
      fromWatts: number;
      toWatts: number;
      label: string;
      percentLabel?: string;
    }
  | {
      kind: 'band';
      minWatts: number;
      maxWatts: number;
      midpointWatts: number;
      label: string;
    }
  | {
      kind: 'free';
      label: string;
    };

export type RideMode = 'erg' | 'slope' | 'resistance' | 'hr';
export type IntervalSettings = {
  mode: RideMode;
  watts: number;
  endWatts?: number;
  scale: number;
  grade: number;
  load: number;
  bpm: number;
  low: number;
  high: number;
  hold: boolean;
};

export type TrainerSegment = {
  settings?: IntervalSettings;
  repetitions?: number;
  id: string;
  path: string;
  occurrence: number;
  stepKind: IntervalStep['kind'];
  stepLabel: string;
  startSeconds: number;
  /** Null when the step ends on the lap button or by distance. */
  durationSeconds: number | null;
  endsOnLapButton: boolean;
  effort: TrainerEffort;
  cue: string;
  notes: string;
};

export type TrainerPlan = {
  kind: 'workout' | 'quick';
  workoutId: string | null;
  title: string;
  notes: string;
  segments: TrainerSegment[];
  timedTotalSeconds: number;
  hasOpenSegments: boolean;
  hasBands: boolean;
  usesFtp: boolean;
};

export type TrainerPlanAnalysis =
  { ok: true; plan: TrainerPlan } | { ok: false; issues: WorkoutIssue[] };

export type TrainerTargetCommand =
  { mode: 'erg'; watts: number } | { mode: 'slope'; gradePercent: number };

export type CyclingWorkoutSummary = {
  id: string;
  title: string;
  date: string | null;
  planTitle: string | null;
  durationSeconds: number | null;
  ready: boolean;
  href: string;
  calendarHref: string;
};

const positive = (n: number) => Number.isFinite(n) && n > 0;

export function isCyclingWorkout(workout: WorkoutPrescription): boolean {
  return !isRest(workout) && workout.sport === 'cycling' && validSportSelection(workout);
}

export function normalizeFtp(ftp: number | null | undefined): number | null {
  return ftp != null && Number.isInteger(ftp) && ftp >= 1 && ftp <= 3000 ? ftp : null;
}

function formatDistanceLabel(meters: number): string {
  if (meters >= 1000) {
    const km = meters / 1000;
    return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

function formatPaceLabel(secondsPerKm: number): string {
  const rounded = Math.round(secondsPerKm);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')}/km`;
}

function resolveIntervalEffort(
  target: IntervalStep['target'],
  ftp: number | null,
  path: string,
  label: string,
  report: (issuePath: string, message: string, extra?: Partial<WorkoutIssue>) => void,
): { effort: TrainerEffort | null; usesFtp: boolean } {
  if (!target) {
    return { effort: { kind: 'free', label: 'Free ride' }, usesFtp: false };
  }
  if (target.kind === 'powerWatts') {
    const validMin = positive(target.min);
    const validMax = positive(target.max) && target.max >= target.min;
    if (!validMin) report(`${path}.min`, `${label} needs a positive minimum power in watts.`);
    if (!validMax)
      report(`${path}.max`, `${label} needs a positive maximum power at or above the minimum.`);
    if (!validMin || !validMax) return { effort: null, usesFtp: false };
    const min = Math.round(target.min);
    const max = Math.round(target.max);
    if (min === max) {
      return {
        effort: { kind: 'erg', fromWatts: min, toWatts: min, label: `${min} W` },
        usesFtp: false,
      };
    }
    return {
      effort: {
        kind: 'band',
        minWatts: min,
        maxWatts: max,
        midpointWatts: Math.round((min + max) / 2),
        label: `${min}–${max} W`,
      },
      usesFtp: false,
    };
  }
  if (target.kind === 'powerPercentFtp') {
    if (!positive(target.percent)) {
      report(`${path}.percent`, `${label} needs a positive FTP percentage.`);
      return { effort: null, usesFtp: true };
    }
    if (ftp === null) {
      report(
        'profile.ftpWatts',
        'Set your cycling FTP (1–3,000 W) in Settings to ride percentage-of-FTP targets.',
        { link: PROFILE_LINK },
      );
      return { effort: null, usesFtp: true };
    }
    const watts = Math.max(1, Math.round((target.percent / 100) * ftp));
    return {
      effort: {
        kind: 'erg',
        fromWatts: watts,
        toWatts: watts,
        percentLabel: `${target.percent}% FTP`,
        label: `${watts} W (${target.percent}% FTP)`,
      },
      usesFtp: true,
    };
  }
  if (target.kind === 'powerRampPercentFtp') {
    const validStart = positive(target.startPercent);
    const validEnd = positive(target.endPercent);
    if (!validStart)
      report(`${path}.startPercent`, `${label} needs a positive starting FTP percentage.`);
    if (!validEnd) report(`${path}.endPercent`, `${label} needs a positive ending FTP percentage.`);
    if (!validStart || !validEnd) return { effort: null, usesFtp: true };
    if (ftp === null) {
      report(
        'profile.ftpWatts',
        'Set your cycling FTP (1–3,000 W) in Settings to ride percentage-of-FTP ramps.',
        { link: PROFILE_LINK },
      );
      return { effort: null, usesFtp: true };
    }
    const fromWatts = Math.max(1, Math.round((target.startPercent / 100) * ftp));
    const toWatts = Math.max(1, Math.round((target.endPercent / 100) * ftp));
    return {
      effort: {
        kind: 'ramp',
        fromWatts,
        toWatts,
        percentLabel: `${target.startPercent}% → ${target.endPercent}% FTP`,
        label: `${fromWatts} → ${toWatts} W (${target.startPercent}% → ${target.endPercent}% FTP)`,
      },
      usesFtp: true,
    };
  }
  if (target.kind === 'heartRateBpm') {
    const labelText =
      target.min === target.max
        ? `${Math.round(target.min)} bpm (Free ride)`
        : `${Math.round(target.min)}–${Math.round(target.max)} bpm (Free ride)`;
    return { effort: { kind: 'free', label: labelText }, usesFtp: false };
  }
  if (target.kind === 'rpe') {
    const labelText =
      target.min === target.max
        ? `RPE ${target.min} (Free ride)`
        : `RPE ${target.min}–${target.max} (Free ride)`;
    return { effort: { kind: 'free', label: labelText }, usesFtp: false };
  }
  const paceText =
    target.min === target.max
      ? `${formatPaceLabel(target.min)} (Free ride)`
      : `${formatPaceLabel(target.min)}–${formatPaceLabel(target.max)} (Free ride)`;
  return { effort: { kind: 'free', label: paceText }, usesFtp: false };
}

/** Expand a saved cycling workout into a live smart-trainer timeline. */
export function buildTrainerPlan(
  workout: WorkoutPrescription & { id?: string },
  ftp: number | null | undefined,
): TrainerPlanAnalysis {
  const issues = new Map<string, WorkoutIssue>();
  const report = (path: string, message: string, extra?: Partial<WorkoutIssue>) => {
    if (!issues.has(path)) issues.set(path, { path, message, ...extra });
  };

  if (!isCyclingWorkout(workout)) {
    return {
      ok: false,
      issues: [{ path: 'sport', message: 'Choose a cycling workout to control the trainer.' }],
    };
  }

  const steps = Array.isArray(workout.steps) ? workout.steps : [];
  if (!steps.length) {
    report(
      'steps',
      'This cycling workout has no structured steps. Add steps in the workout editor or switch to Quick ERG mode.',
    );
    return { ok: false, issues: [...issues.values()] };
  }

  const validFtp = normalizeFtp(ftp);
  const segments: TrainerSegment[] = [];
  let usesFtp = false;
  let hasOpenSegments = false;
  let hasBands = false;
  let elapsed = 0;
  let compensation = 0;
  let boundary = 0;
  let totalCount = 0;

  for (const [index, step] of steps.entries()) {
    const path = `steps.${index}`;
    const label = `Step ${index + 1}`;
    const isRepeat = step?.kind === 'repeat';
    const times = isRepeat ? step.times : 1;
    const children: IntervalStep[] = isRepeat ? step.steps : [step];

    if (
      isRepeat &&
      (!Number.isInteger(times) ||
        times < 2 ||
        times > 100 ||
        !Array.isArray(children) ||
        !children.length ||
        children.length > 50)
    ) {
      report(
        path +
          (Array.isArray(children) && children.length > 0 && children.length <= 50
            ? '.times'
            : '.steps'),
        `${label} needs 2–100 repetitions of 1–50 steps.`,
      );
      continue;
    }

    totalCount += times * children.length;
    if (totalCount > MAX_SEGMENTS) {
      report(
        isRepeat ? `${path}.times` : path,
        `${label} exceeds the ${MAX_SEGMENTS}-segment live trainer limit. Reduce repeats to ride it.`,
      );
      break;
    }

    const prepared = children.map((child, childIndex) => {
      const childPath = isRepeat ? `${path}.steps.${childIndex}` : path;
      const childLabel = isRepeat ? `${label}, child ${childIndex + 1}` : label;
      if (!child || !Object.hasOwn(STEP_NAMES, child.kind)) {
        report(
          childPath,
          `${childLabel} must be a warm-up, work, recovery or cool-down. Keep repeats one level deep.`,
        );
        return null;
      }

      const isLap = Boolean(child.endsOnLapButton);
      const isDistance = child.distanceMeters != null && positive(child.distanceMeters);
      const isTimed = child.durationSeconds !== null && positive(child.durationSeconds);

      if (!isTimed && !isLap && !isDistance) {
        report(
          `${childPath}.durationSeconds`,
          `${childLabel} needs a positive duration, distance, or lap-button ending.`,
        );
      }

      const { effort, usesFtp: stepUsesFtp } = resolveIntervalEffort(
        child.target,
        validFtp,
        `${childPath}.target`,
        childLabel,
        report,
      );
      usesFtp ||= stepUsesFtp;

      if (effort?.kind === 'ramp' && !isTimed) {
        report(
          `${childPath}.durationSeconds`,
          `${childLabel} power ramps require a timed duration. Set a duration in seconds or use a fixed power target.`,
        );
      }

      const stepLabel = STEP_NAMES[child.kind];
      const cueParts: string[] = [stepLabel];
      if (isDistance && child.distanceMeters != null) {
        cueParts.push(`Target ${formatDistanceLabel(child.distanceMeters)} · press Next when done`);
      } else if (isLap) {
        cueParts.push('Open lap · press Next when ready');
      }
      if (effort?.kind === 'band') {
        cueParts.push(`Range ${effort.label} · ERG midpoint ${effort.midpointWatts} W (or Slope)`);
      }
      if (child.notes.trim()) {
        cueParts.push(child.notes.trim());
      }

      return {
        path: childPath,
        label: childLabel,
        stepKind: child.kind,
        stepLabel,
        seconds: isTimed ? child.durationSeconds! : null,
        endsOnLapButton: isLap || isDistance,
        effort,
        cue: cueParts.join(' · '),
        notes: child.notes.trim(),
      };
    });

    for (let occurrence = 1; occurrence <= times; occurrence++) {
      for (const block of prepared) {
        if (!block || !block.effort) continue;
        if (block.effort.kind === 'band') hasBands = true;

        if (block.seconds !== null) {
          const increment = block.seconds - compensation;
          const nextElapsed = elapsed + increment;
          compensation = nextElapsed - elapsed - increment;
          elapsed = nextElapsed;
          const nextBoundary = Math.round(elapsed);
          const duration = nextBoundary - boundary;
          if (!Number.isSafeInteger(nextBoundary) || duration < 1) {
            report(
              `${block.path}.durationSeconds`,
              `${block.label} cannot be represented in whole seconds. Adjust its duration.`,
            );
            continue;
          }
          segments.push({
            id: `${block.path}#${occurrence}`,
            path: block.path,
            occurrence,
            repetitions: times,
            stepKind: block.stepKind,
            stepLabel: block.stepLabel,
            startSeconds: boundary,
            durationSeconds: duration,
            endsOnLapButton: false,
            effort: block.effort,
            cue: block.cue,
            notes: block.notes,
          });
          boundary = nextBoundary;
        } else if (block.endsOnLapButton) {
          hasOpenSegments = true;
          segments.push({
            id: `${block.path}#${occurrence}`,
            path: block.path,
            occurrence,
            repetitions: times,
            stepKind: block.stepKind,
            stepLabel: block.stepLabel,
            startSeconds: boundary,
            durationSeconds: null,
            endsOnLapButton: true,
            effort: block.effort,
            cue: block.cue,
            notes: block.notes,
          });
        }
      }
    }
  }

  if (issues.size) {
    return { ok: false, issues: [...issues.values()] };
  }
  return {
    ok: true,
    plan: {
      kind: 'workout',
      workoutId: workout.id ?? null,
      title: workout.title,
      notes: workout.notes,
      segments,
      timedTotalSeconds: boundary,
      hasOpenSegments,
      hasBands,
      usesFtp,
    },
  };
}

/** Build a free-form Quick ERG / Manual Slope session without selecting a saved workout. */
export function createQuickErgPlan(
  initialWatts: number,
  mode: 'erg' | 'slope' = 'erg',
): TrainerPlan {
  const safeWatts = Math.max(20, Math.min(2000, Math.round(initialWatts)));
  const effort: TrainerEffort =
    mode === 'erg'
      ? { kind: 'erg', fromWatts: safeWatts, toWatts: safeWatts, label: `${safeWatts} W` }
      : { kind: 'free', label: 'Virtual road grade' };
  return {
    kind: 'quick',
    workoutId: null,
    title: 'Quick ERG / Slope',
    notes: '',
    segments: [
      {
        id: 'quick#1',
        path: 'quick',
        occurrence: 1,
        stepKind: 'work',
        stepLabel: mode === 'erg' ? 'Quick ERG' : 'Quick Slope',
        startSeconds: 0,
        durationSeconds: null,
        endsOnLapButton: true,
        effort,
        cue:
          mode === 'erg'
            ? 'Trainer holds target watts automatically. Nudge live with ±5 W / ±10 W.'
            : 'Simulates a virtual road grade. Shift gears—or tap the grade steppers/presets below.',
        notes: '',
      },
    ],
    timedTotalSeconds: 0,
    hasOpenSegments: true,
    hasBands: false,
    usesFtp: false,
  };
}

/** Compute the live target command (ERG watts or Slope grade %) for a segment at a given offset. */
export function resolveSegmentTarget(
  segment: TrainerSegment,
  offsetSeconds: number,
  options: {
    biasPercent: number;
    bailoutToSlope: boolean;
    bandUseErg: boolean;
    slopePercent: number;
  },
): TrainerTargetCommand {
  const { biasPercent, bailoutToSlope, bandUseErg, slopePercent } = options;
  const scale = biasPercent / 100;

  if (bailoutToSlope) {
    return { mode: 'slope', gradePercent: slopePercent };
  }

  const { effort } = segment;
  if (effort.kind === 'erg') {
    return { mode: 'erg', watts: Math.max(1, Math.round(effort.fromWatts * scale)) };
  }
  if (effort.kind === 'ramp') {
    const span = segment.durationSeconds !== null ? segment.durationSeconds - 1 : 0;
    const ratio = span > 0 ? Math.max(0, Math.min(1, offsetSeconds / span)) : 0;
    const interpolated = effort.fromWatts + (effort.toWatts - effort.fromWatts) * ratio;
    return { mode: 'erg', watts: Math.max(1, Math.round(interpolated * scale)) };
  }
  if (effort.kind === 'band') {
    if (bandUseErg) {
      return { mode: 'erg', watts: Math.max(1, Math.round(effort.midpointWatts * scale)) };
    }
    return { mode: 'slope', gradePercent: slopePercent };
  }
  return { mode: 'slope', gradePercent: slopePercent };
}

/** Peak watts across a plan, used for scaling the SVG workout profile vertically. */
export function planPeakWatts(plan: TrainerPlan, biasPercent = 100): number {
  const scale = biasPercent / 100;
  let peak = 150;
  for (const seg of plan.segments) {
    const e = seg.effort;
    if (e.kind === 'erg' || e.kind === 'ramp') {
      peak = Math.max(peak, Math.round(Math.max(e.fromWatts, e.toWatts) * scale));
    } else if (e.kind === 'band') {
      peak = Math.max(peak, Math.round(e.maxWatts * scale));
    }
  }
  return Math.max(100, peak);
}

/** List all cycling workouts in the loaded workspace ordered by upcoming date, then recent, then plan. */
export function listCyclingWorkouts(data: WorkspaceState, today: string): CyclingWorkoutSummary[] {
  const ftp = data.profile?.ftpWatts;
  const planById = new Map(data.plans.map((p) => [p.id, p]));
  const items: CyclingWorkoutSummary[] = [];

  for (const workout of data.workouts) {
    if (!isCyclingWorkout(workout)) continue;
    const date = effectiveDate(workout, data.plans);
    const planTitle =
      workout.schedule.kind === 'plan'
        ? (planById.get(workout.schedule.planId)?.title ?? null)
        : null;
    const calendarHref = date
      ? `/calendar?date=${date}&workout=${encodeURIComponent(workout.id)}`
      : workout.schedule.kind === 'plan'
        ? `/plans?plan=${encodeURIComponent(workout.schedule.planId)}`
        : '/calendar';
    items.push({
      id: workout.id,
      title: workout.title,
      date,
      planTitle,
      durationSeconds: workout.durationSeconds,
      ready: buildTrainerPlan(workout, ftp).ok,
      href: `/trainer?workout=${encodeURIComponent(workout.id)}`,
      calendarHref,
    });
  }

  items.sort((left, right) => {
    if (left.ready !== right.ready) return left.ready ? -1 : 1;
    const leftUpcoming = left.date !== null && left.date >= today;
    const rightUpcoming = right.date !== null && right.date >= today;
    if (leftUpcoming !== rightUpcoming) return leftUpcoming ? -1 : 1;
    if (left.date && right.date) {
      if (leftUpcoming) return left.date.localeCompare(right.date);
      return right.date.localeCompare(left.date);
    }
    if (left.date !== right.date) return left.date ? -1 : 1;
    return left.title.localeCompare(right.title);
  });

  return items;
}

export function workoutCalendarHref(workout: Workout, data: WorkspaceState): string {
  const date = effectiveDate(workout, data.plans);
  if (date) return `/calendar?date=${date}&workout=${encodeURIComponent(workout.id)}`;
  if (workout.schedule.kind === 'plan') {
    return `/plans?plan=${encodeURIComponent(workout.schedule.planId)}`;
  }
  return '/calendar';
}
