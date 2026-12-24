import { gradeThresholds, type RecordedSplit, type TracePoint } from '@athlete-panel/contracts';

export function gradeBand(grade: number | null) {
  if (grade === null) return null;
  const i = gradeThresholds.findIndex((threshold) => grade < threshold);
  return i < 0 ? gradeThresholds.length : i;
}

export type Section = { from: number; to: number; kind: RecordedSplit['kind']; partial: boolean };
type Cell = Section & { rise: number; band: number | null; restart: boolean };
const length = (s: Section) => s.to - s.from;

// Partition on the measured axis. Distance in an interrupted edge is not
// measurable, but its full duration and the break still belong to the next row.
export function measuredAxis(points: TracePoint[]) {
  const axis = [0];
  // Continuous altitude samples may survive a lost distance signal. Preserve
  // those gains and losses separately from any measured slope.
  let unlocatedGain: number | null = null,
    unlocatedLoss: number | null = null;
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!,
      prev = points[i - 1]!;
    if (!p.breakBefore && !p.distanceKnown && p.elevation !== null && prev.elevation !== null) {
      const delta = p.elevation - prev.elevation;
      unlocatedGain = (unlocatedGain ?? 0) + Math.max(0, delta);
      unlocatedLoss = (unlocatedLoss ?? 0) + Math.max(0, -delta);
    }
    axis.push(axis[i - 1]! + (p.breakBefore || !p.distanceKnown ? 0 : p.meters - prev.meters));
  }
  const total = axis.at(-1)!;
  function original(m: number) {
    if (m === 0) return 0;
    if (m === total) return points.at(-1)!.meters;
    let lo = 1,
      hi = axis.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (axis[mid]! < m) lo = mid + 1;
      else hi = mid;
    }
    return points[lo]!.meters - (axis[lo]! - m);
  }
  return { axis, total, original, unlocatedGain, unlocatedLoss };
}

// Smooth by measuring net change over at least 50 horizontal metres.
// A short tail stays in its own band. Never smooth across missing data.
export function terrainCells(points: TracePoint[], axis: number[]) {
  const cells: Cell[] = [];
  let start = 0,
    restart = true;
  function flush(end: number) {
    const from = axis[start]!,
      to = axis[end]!;
    const a = points[start]!.elevation,
      b = points[end]!.elevation;
    if (to > from) {
      const rise = a === null || b === null ? null : b - a;
      const band = gradeBand(
        rise === null ? null : Number(((100 * rise) / (to - from)).toFixed(7)),
      );
      const kind =
        band === null ? 'unknown' : band < 3 ? 'descent' : band > 3 ? 'climb' : 'runnable';
      cells.push({ from, to, rise: rise ?? 0, band, kind, restart, partial: false });
      restart = false;
    }
    start = end;
  }
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!,
      prev = points[i - 1]!;
    if (p.breakBefore || !p.distanceKnown) {
      flush(i - 1);
      start = i;
      restart = true;
    } else if (p.elevation === null || prev.elevation === null) {
      flush(i - 1);
      flush(i);
    } else if (axis[i]! - axis[start]! >= 50) flush(i);
  }
  if (points.length) flush(points.length - 1);
  return cells;
}

function coalesce(cells: Cell[]) {
  const groups: Cell[] = [];
  for (const cell of cells) {
    const last = groups.at(-1);
    if (!cell.restart && last?.kind === cell.kind) {
      last.to = cell.to;
      last.rise += cell.rise;
    } else groups.push({ ...cell });
  }
  return groups;
}

export function terrainSections(cells: Cell[]): Section[] {
  const runs = coalesce(cells);
  // Fill a single short interruption between two sustained slopes of the
  // same sign. Use the original neighbours to avoid chaining through noise.
  const sustained = (r: Cell) =>
    (r.kind === 'climb' || r.kind === 'descent') && length(r) >= 150 && Math.abs(r.rise) >= 6;
  const smoothed = runs.map((r, i) => {
    const left = runs[i - 1],
      right = runs[i + 1];
    if (
      !r.restart &&
      right &&
      !right.restart &&
      left &&
      sustained(left) &&
      sustained(right) &&
      left.kind === right.kind &&
      r.kind !== 'unknown' &&
      length(r) < 100 &&
      Math.abs(r.rise) < 6
    )
      return { ...r, kind: left.kind };
    return r;
  });
  return coalesce(
    coalesce(smoothed).map((r) =>
      sustained(r) || r.kind === 'unknown' ? r : { ...r, kind: 'runnable' as const },
    ),
  );
}
