import {
  isRest,
  validSportSelection,
  type WorkoutPrescription,
  type WorkoutIssue,
  type WorkoutStep,
} from '@athlete-panel/contracts';

const stepNames = { warmup: 'Warm-up', work: 'Work', recovery: 'Recovery', cooldown: 'Cool-down' };
const percentFormatter = new Intl.NumberFormat('en', {
  style: 'percent',
  maximumSignificantDigits: 8,
  useGrouping: false,
});
const previewPercent = new Intl.NumberFormat('en', {
  style: 'percent',
  maximumFractionDigits: 1,
  useGrouping: false,
});
type Interval = Exclude<WorkoutStep, { kind: 'repeat' }>;
type Effort = { kind: 'fixed' | 'band' | 'ramp'; from: number; to: number; label: string };
export type RideSegment = {
  path: string;
  occurrence: number;
  start: number;
  duration: number;
  cue: string;
  previewCue?: string;
  effort: Effort;
};
export type Ride = {
  title: string;
  notes: string;
  segments: RideSegment[];
  total: number;
  usesWatts: boolean;
};
export type ZwoFile = { xml: string; filename: string; hasRanges: boolean };
type Analysis = { ok: true; ride: Ride } | { ok: false; issues: WorkoutIssue[] };

export function isCyclingWorkout(workout: WorkoutPrescription) {
  return !isRest(workout) && workout.sport === 'cycling' && validSportSelection(workout);
}
function validText(value: string) {
  return [...value].every((char) => {
    const code = char.codePointAt(0)!;
    return (
      [9, 10, 13].includes(code) ||
      (code >= 32 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      code >= 0x10000
    );
  });
}
function escapeXml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
    .replaceAll('\r', '&#13;')
    .replaceAll('\n', '&#10;')
    .replaceAll('\t', '&#9;');
}

function filename(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 80)
    .replace(/^-|-$/g, '');
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(slug);
  return `${reserved ? `workout-${slug}` : slug || 'workout'}.zwo`;
}

const positive = (n: number) => Number.isFinite(n) && n > 0;
const profileLink = { href: '/settings?tab=profile', label: 'Settings → Profile & zones' };

type Report = (path: string, message: string, extra?: Partial<WorkoutIssue>) => void;
type Target = NonNullable<Interval['target']>;

function checkText(path: string, value: string, label: string, report: Report) {
  if (!validText(value))
    report(
      path,
      label + ' contains a character XML cannot represent. Edit that text before downloading.',
    );
}
function wattEffort(
  target: Extract<Target, { min: number }>,
  ftp: number | null,
  path: string,
  label: string,
  report: Report,
): Effort | undefined {
  const { min, max } = target;
  const validMin = positive(min) && (ftp === null || positive(min / ftp));
  const validMax = positive(max) && max >= min;
  if (!validMin)
    report(
      path + '.min',
      label + ' needs a positive minimum in watts representable relative to your FTP.',
    );
  if (!validMax)
    report(path + '.max', label + ' needs a positive maximum at or above the minimum.');
  if (!validMin || !validMax || ftp === null) return;
  return {
    kind: min === max ? 'fixed' : 'band',
    from: min / ftp,
    to: max / ftp,
    label: min === max ? `${min} W` : `${min}–${max} W`,
  };
}
function intervalEffort(
  target: Interval['target'],
  ftp: number | null,
  path: string,
  label: string,
  report: Report,
): Effort | undefined {
  if (target?.kind === 'powerWatts') {
    if (ftp === null)
      report('profile.ftpWatts', 'Set your cycling FTP (1–3,000 W) before downloading.', {
        link: profileLink,
      });
    return wattEffort(target, ftp, path, label, report);
  }
  if (target?.kind === 'powerPercentFtp') {
    if (!positive(target.percent / 100))
      report(path + '.percent', label + ' needs a positive FTP percentage.');
    return {
      kind: 'fixed',
      from: target.percent / 100,
      to: target.percent / 100,
      label: `${target.percent}% FTP`,
    };
  }
  if (target?.kind === 'powerRampPercentFtp') {
    const { startPercent, endPercent } = target;
    if (!positive(startPercent / 100))
      report(path + '.startPercent', label + ' needs a positive starting FTP percentage.');
    if (!positive(endPercent / 100))
      report(path + '.endPercent', label + ' needs a positive ending FTP percentage.');
    return {
      kind: 'ramp',
      from: startPercent / 100,
      to: endPercent / 100,
      label: `${startPercent}% → ${endPercent}% FTP`,
    };
  }
  report(path, label + ' needs a power target. Choose watts, a percentage of FTP or a power ramp.');
}
function prepareInterval(
  step: Interval,
  path: string,
  label: string,
  ftp: number | null,
  report: Report,
) {
  if (!step || !Object.hasOwn(stepNames, step.kind)) {
    report(
      path,
      label + ' must be a warm-up, work, recovery or cool-down. Keep repeats one level deep.',
    );
    return;
  }
  const seconds = step.durationSeconds;
  if (step.endsOnLapButton || step.distanceMeters != null)
    report(
      path + (step.endsOnLapButton ? '.endsOnLapButton' : '.distanceMeters'),
      label + ' needs a timed ending. Set a duration in seconds and clear its previous ending.',
      {
        fix: 'change-to-time',
      },
    );
  else if (seconds === null || !positive(seconds))
    report(path + '.durationSeconds', label + ' needs a positive time in seconds.');
  checkText(path + '.notes', step.notes, label + ' instructions', report);
  const effort = intervalEffort(step.target, ftp, path + '.target', label, report);
  function cue(formatter: Intl.NumberFormat) {
    const parts = [stepNames[step.kind]];
    if (effort?.kind === 'band')
      parts.push(
        `Ride at ${formatter.format(effort.from).replace('%', '')}–${formatter.format(effort.to)} FTP (${effort.label})`,
      );
    if (step.notes) parts.push(step.notes);
    return parts.join(' · ');
  }
  // Keep precise bounds if display rounding would erase a positive or narrow range.
  const compact =
    effort?.kind === 'band' &&
    previewPercent.format(effort.from) !== '0%' &&
    previewPercent.format(effort.from) !== previewPercent.format(effort.to);
  if (seconds !== null && positive(seconds))
    return {
      path,
      label,
      seconds,
      effort,
      cue: cue(percentFormatter),
      previewCue: compact ? cue(previewPercent) : undefined,
      usesWatts: step.target?.kind === 'powerWatts',
    };
}

export function analyzeWorkout(
  workout: WorkoutPrescription,
  ftp: number | null | undefined,
): Analysis {
  const issues = new Map<string, WorkoutIssue>();
  const issue: Report = (path, message, extra) => {
    if (!issues.has(path)) issues.set(path, { path, message, ...extra });
  };
  if (!isCyclingWorkout(workout))
    return {
      ok: false,
      issues: [{ path: 'sport', message: 'Choose a cycling workout to download a ZWO file.' }],
    };
  checkText('title', workout.title, 'Workout title', issue);
  checkText('notes', workout.notes, 'Workout notes', issue);
  if (workout.exercises?.length)
    issue(
      'exercises',
      'This workout includes strength exercises. Use a cycling-only prescription to export all its steps.',
    );
  const steps = Array.isArray(workout.steps) ? workout.steps : [];
  if (!steps.length)
    issue('steps', 'Add timed power steps in the workout editor before downloading.');
  const exportFtp = ftp != null && Number.isInteger(ftp) && ftp >= 1 && ftp <= 3000 ? ftp : null;
  let usesWatts = false,
    count = 0,
    elapsed = 0,
    compensation = 0,
    boundary = 0;
  const segments: RideSegment[] = [];
  for (const [i, step] of steps.entries()) {
    const path = `steps.${i}`,
      label = `Step ${i + 1}`;
    const repeat = step?.kind === 'repeat';
    const times = repeat ? step.times : 1;
    const children = repeat ? step.steps : [step];
    if (
      repeat &&
      (!Number.isInteger(times) ||
        times < 2 ||
        times > 100 ||
        !Array.isArray(children) ||
        !children.length ||
        children.length > 50)
    ) {
      issue(
        path +
          (Array.isArray(children) && children.length > 0 && children.length <= 50
            ? '.times'
            : '.steps'),
        label + ' needs 2–100 repetitions of 1–50 timed steps.',
      );
      continue;
    }
    const room = 250 - count;
    count += times * children.length;
    if (count > 250) {
      issue(
        repeat ? path + '.times' : path,
        (repeat
          ? `${label}, child ${(room % children.length) + 1} (repeat ${Math.floor(room / children.length) + 1})`
          : label) +
          ' exceeds the 250-block Zwift limit. Shorten the workout or reduce its repeats.',
      );
      break;
    }
    const prepared = children.map((child, j) =>
      prepareInterval(
        child,
        repeat ? `${path}.steps.${j}` : path,
        repeat ? `${label}, child ${j + 1}` : label,
        exportFtp,
        issue,
      ),
    );
    for (let iteration = 1; iteration <= times; iteration++)
      for (const block of prepared) {
        if (!block) continue;
        usesWatts ||= block.usesWatts;
        // Compensated accumulation preserves fractional boundaries across repeat iterations.
        const increment = block.seconds - compensation;
        const nextElapsed = elapsed + increment;
        compensation = nextElapsed - elapsed - increment;
        elapsed = nextElapsed;
        const next = Math.round(elapsed);
        const duration = next - boundary;
        if (!Number.isSafeInteger(next) || duration < 1) {
          const field = block.path + '.durationSeconds';
          issue(
            field,
            block.label + ' cannot be represented in whole seconds. Adjust its duration.',
          );
        } else if (block.effort)
          segments.push({
            path: block.path,
            occurrence: iteration,
            start: boundary,
            duration,
            effort: block.effort,
            cue: block.cue,
            previewCue: block.previewCue,
          });
        boundary = next;
      }
  }
  return issues.size
    ? { ok: false, issues: [...issues.values()] }
    : {
        ok: true,
        ride: { title: workout.title, notes: workout.notes, usesWatts, segments, total: boundary },
      };
}

export function serializeRide(ride: Ride): ZwoFile {
  const blocks = ride.segments
    .map(({ duration, effort, cue }) => {
      const tag =
        effort.kind === 'band' ? 'FreeRide' : effort.kind === 'ramp' ? 'Ramp' : 'SteadyState';
      const power =
        effort.kind === 'band'
          ? 'FlatRoad="0"'
          : effort.kind === 'ramp'
            ? `PowerLow="${effort.from}" PowerHigh="${effort.to}"`
            : `Power="${effort.from}"`;
      return `    <${tag} Duration="${duration}" ${power}><textevent timeoffset="0" message="${escapeXml(cue)}"/></${tag}>`;
    })
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<workout_file>\n  <author>Athlete Panel</author>\n  <name>${escapeXml(ride.title)}</name>\n  <description>${escapeXml(ride.notes)}</description>\n  <sportType>bike</sportType>\n  <workout>\n${blocks}\n  </workout>\n</workout_file>\n`;
  return {
    xml,
    filename: filename(ride.title),
    hasRanges: ride.segments.some((s) => s.effort.kind === 'band'),
  };
}

export function convertWorkout(workout: WorkoutPrescription, ftp: number | null | undefined) {
  const result = analyzeWorkout(workout, ftp);
  return result.ok
    ? { ok: true as const, file: serializeRide(result.ride) }
    : {
        ok: false as const,
        message: result.issues[0]!.message,
        needsFtp: result.issues.some((i) => i.path === 'profile.ftpWatts'),
      };
}
