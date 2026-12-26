import type { RecordingTraces, RecordedSplit } from '@athlete-panel/contracts';
import { groundDistance } from './track-elevation';

type Anchor = { latitude: number; longitude: number; at: number; run: number };
// Server-only index. Never return points, headings or spatial keys to the caller.
export function routeIndex({ points }: Pick<RecordingTraces, 'points'>) {
  const anchors: Anchor[] = [];
  const cells = new Map<string, Anchor[]>();
  const hasGPS = points.some((p) => p.position);
  let run = 0;
  const lat = points.find((p) => p.position)?.position?.[0] ?? 0;
  const scale = Math.cos((lat * Math.PI) / 180) * 111195;
  const cell = (p: Anchor) =>
    [Math.floor((p.latitude * 111195) / 50), Math.floor((p.longitude * scale) / 50)] as const;
  // Interpolate only between adjacent, supported fixes. Bound work for long rides.
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!,
      q = points[i]!;
    if (
      !p.position ||
      !q.position ||
      !q.distanceKnown ||
      (q.breakBefore && !(q.breakBefore === 'pause' && q.meters === p.meters)) ||
      q.meters - p.meters > 150
    ) {
      run++;
      continue;
    }
    for (let at = Math.ceil(p.meters / 25) * 25; at <= q.meters; at += 25) {
      if (q.meters <= p.meters || anchors.at(-1)?.at === at) continue;
      if (anchors.length >= 24000) return { hasGPS, anchors: [], lookup: () => null };
      const t = (at - p.meters) / (q.meters - p.meters);
      const anchor = {
        at,
        run,
        latitude: p.position[0] + t * (q.position[0] - p.position[0]),
        longitude: p.position[1] + t * (q.position[1] - p.position[1]),
      };
      anchors.push(anchor);
      const key = cell(anchor).join(',');
      const list = cells.get(key) ?? [];
      list.push(anchor);
      cells.set(key, list);
    }
  }
  function lookup(p: Anchor) {
    const [x, y] = cell(p);
    let best: Anchor | null = null,
      nearest = Infinity,
      low = Infinity,
      high = -Infinity;
    for (let a = x - 1; a <= x + 1; a++)
      for (let b = y - 1; b <= y + 1; b++) {
        const bucket = cells.get(a + ',' + b) ?? [];
        if (bucket.length > 32) return null;
        for (const q of bucket) {
          const d = groundDistance(p, q);
          if (d > 30) continue;
          low = Math.min(low, q.at);
          high = Math.max(high, q.at);
          if (high - low > 100) return null; // Another pass, in either direction.
          if (d < nearest) {
            best = q;
            nearest = d;
          }
        }
      }
    return best;
  }
  return { hasGPS, anchors, lookup };
}
type Index = ReturnType<typeof routeIndex>;
export function alignedSections(a: Index, b: Index, sameDistance: boolean) {
  const gps = a.hasGPS && b.hasGPS;
  // Check each track for repeated passes. A close point at a crossing is insufficient.
  const matches = gps ? a.anchors.map((p) => a.lookup(p) && b.lookup(p)) : [];
  type Section = Pick<RecordedSplit, 'interval' | 'kind' | 'partial' | 'complete'>;
  return (x: Section, y: Section) => {
    if (!x.complete || !y.complete || x.partial || y.partial || x.kind !== y.kind) return null;
    const start = x.interval.from,
      end = x.interval.to;
    const left = y.interval.from,
      right = y.interval.to;
    if (Math.abs(end - start - (right - left)) > Math.max(10, 0.03 * (end - start))) return null;
    if (!gps)
      return sameDistance && Math.abs(start - left) <= 25 && Math.abs(end - right) <= 25
        ? ('distance' as const)
        : null;
    const i = a.anchors.findIndex((p) => p.at >= start);
    if (i < 0 || a.anchors[i]!.at - start > 25) return null;
    let last: Anchor | undefined;
    let prev = start;
    for (let j = i; j < a.anchors.length && a.anchors[j]!.at <= end; j++) {
      const p = a.anchors[j]!,
        q = matches[j];
      if (
        !q ||
        p.run !== a.anchors[i]!.run ||
        p.at - prev > 25 ||
        (last && (q.at < last.at || q.at - last.at > 50 || last.run !== q.run)) ||
        Math.abs(q.at - (left + ((right - left) * (p.at - start)) / (end - start))) > 35
      )
        return null;
      last = q;
      prev = p.at;
    }
    return last && end - prev <= 25 && Math.abs(last.at - right) <= 35
      ? ('directed overlap' as const)
      : null;
  };
}
