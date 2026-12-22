import { createHash } from 'node:crypto';
import type { Workout, WorkoutStep } from '@athlete-panel/contracts';

/** COROS MCP sport types: 1 running, 2 cycling, 5 trail running. */
type SportType = 1 | 2 | 5;
type Interval = Extract<WorkoutStep, { kind: 'warmup' | 'work' | 'recovery' | 'cooldown' }>;

export type CorosSection = {
  sectionType?: number;
  targetType?: number;
  targetValue?: number;
  intensityType?: number;
  intensityValueStart?: number;
  intensityValueEnd?: number;
  intervalGroup?: true;
  repeats?: number;
  sets?: CorosSection[];
};
export type CorosCourse = {
  sportType: SportType;
  courseName: string;
  courseDescription: string;
  sections: CorosSection[];
};
export type CourseResult = { course: CorosCourse } | { unsupported: string };

const MAX_REPEATS = 20;
const SECTION_TYPES = { warmup: 1, work: 2, recovery: 3, cooldown: 4 } as const;
const LIMITS = {
  1: [30, 240],
  2: [120, 1499],
  4: [10, 2000],
} as const;

function sportType(workout: Workout): SportType | null {
  if (workout.sport === 'cycling') return 2;
  if (workout.sport !== 'running') return null;
  return workout.sportSubgroup === 'trail_running' ? 5 : 1;
}

const intervals = (steps: WorkoutStep[]) =>
  steps.flatMap((step) => (step.kind === 'repeat' ? step.steps : [step]));

function intensity(
  step: Interval,
  sport: SportType,
  ftpWatts: number | null,
): Partial<CorosSection> {
  const target = step.target;
  if (!target) return {};
  let type: 1 | 2 | 4;
  let low: number, high: number;
  switch (target.kind) {
    case 'heartRateBpm':
      [type, low, high] = [1, target.min, target.max];
      break;
    case 'paceSecondsPerKilometer':
      // COROS cycling takes no pace target.
      if (sport === 2) return {};
      [type, low, high] = [2, target.min, target.max];
      break;
    case 'powerWatts':
      [type, low, high] = [4, target.min, target.max];
      break;
    case 'powerPercentFtp':
      if (!ftpWatts) return {};
      [type, low, high] = [4, (target.percent * ftpWatts) / 100, (target.percent * ftpWatts) / 100];
      break;
    case 'powerRampPercentFtp':
      if (!ftpWatts) return {};
      [type, low, high] = [
        4,
        (target.startPercent * ftpWatts) / 100,
        (target.endPercent * ftpWatts) / 100,
      ];
      break;
    default:
      return {};
  }
  const [min, max] = LIMITS[type];
  const start = Math.round(low);
  const end = Math.round(high);
  if (start < min || end > max) return {};
  return { intensityType: type, intensityValueStart: start, intensityValueEnd: end };
}

function length(step: Pick<Interval, 'durationSeconds' | 'distanceMeters'>): CorosSection {
  if (step.distanceMeters !== null)
    return { targetType: 1, targetValue: Math.max(1, Math.round(step.distanceMeters)) };
  if (step.durationSeconds !== null)
    return { targetType: 2, targetValue: Math.max(1, Math.round(step.durationSeconds)) };
  return { targetType: 4 };
}

function section(
  step: Interval,
  sport: SportType,
  ftpWatts: number | null,
  inSet: boolean,
): CorosSection {
  const type = SECTION_TYPES[step.kind];
  return {
    // Inside an interval group COROS accepts only work and recovery sections.
    sectionType: inSet && type !== 2 ? 3 : type,
    ...length(step),
    ...intensity(step, sport, ftpWatts),
  };
}

function sections(steps: WorkoutStep[], sport: SportType, ftpWatts: number | null) {
  return steps.flatMap((step): CorosSection[] => {
    if (step.kind !== 'repeat') return [section(step, sport, ftpWatts, false)];
    const sets = step.steps.map((inner) => section(inner, sport, ftpWatts, true));
    const groups: CorosSection[] = [];
    for (let left = step.times; left > 0; left -= MAX_REPEATS)
      groups.push({ intervalGroup: true, repeats: Math.min(left, MAX_REPEATS), sets });
    return groups;
  });
}

function wholeWorkout(workout: Workout, sport: SportType): CorosSection {
  // Trail running only takes distance targets, so a trail workout keeps its distance.
  if (sport !== 5 && workout.durationSeconds !== null)
    return {
      sectionType: 2,
      ...length({ durationSeconds: workout.durationSeconds, distanceMeters: null }),
    };
  return { sectionType: 2, ...length(workout) };
}

/** Ends every description sent through the MCP: it tells these entries from any other. */
const SENT_BY = ', sent by athlete-panel.';
/** Notes are private and may mention health: they never leave for COROS. */
const description = (workout: Workout) => `${workout.title}${SENT_BY}`.slice(0, 1000);
const courseName = (title: string) => title.slice(0, 100);

/** Whether COROS shows an entry the way `toCorosCourse` sent it for a workout of this title. */
export const isSentCourse = (entry: { name?: string; overview?: string }, title: string) =>
  entry.name?.trim() === courseName(title).trim() && !!entry.overview?.trim().endsWith(SENT_BY);

/** True when a step, or the whole workout without steps, ends on time. */
export function endsOnTime(workout: Workout) {
  return workout.steps.length
    ? intervals(workout.steps).some((step) => step.durationSeconds !== null)
    : workout.distanceMeters === null && workout.durationSeconds !== null;
}

/** Translates a planned workout to the course format of the COROS MCP scheduling tools. */
export function toCorosCourse(workout: Workout, ftpWatts: number | null): CourseResult {
  if (workout.kind === 'rest') return { unsupported: 'Rest day' };
  let sport = sportType(workout);
  if (!sport)
    return { unsupported: 'COROS takes only running, cycling and trail running workouts' };
  // MCP trail workouts cannot end on time: without the Training Hub such a workout goes as a run.
  if (sport === 5 && endsOnTime(workout)) sport = 1;
  return {
    course: {
      sportType: sport,
      courseName: courseName(workout.title),
      courseDescription: description(workout),
      sections: workout.steps.length
        ? sections(workout.steps, sport, ftpWatts)
        : [wholeWorkout(workout, sport)],
    },
  };
}

/** Same date and course give the same fingerprint, so unchanged workouts are never resent. */
export function courseFingerprint(date: string, course: CorosCourse) {
  return createHash('sha256').update(JSON.stringify({ date, course })).digest('hex');
}

/** idInPlan from a createScheduledWorkout or updateScheduledWorkout result. */
export function parseIdInPlan(text: string): string | null {
  return /idInPlan["'\s:=]*"?(\d+)/i.exec(text)?.[1] ?? null;
}
