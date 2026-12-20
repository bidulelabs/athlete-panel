import { useLayoutEffect, useRef, useState } from 'react';

// Each position is a percentage along the date or distance axis.
// Reserve space for the current race and its date first. The fourth row
// belongs to the full list, so crowded seasons never grow the plot unboundedly.
export function markerLanes(
  positions: number[],
  width: number,
  preferredIndex = -1,
): { marks: { index: number; left: number; row: number }[]; lanes: number } {
  // Keep markers still when switching among races that already fit.
  if (preferredIndex >= 0) {
    const normal = markerLanes(positions, width);
    if (normal.lanes <= 3) return normal;
  }
  const preferred = positions[preferredIndex];
  const rows: number[][] = [[], [], []];
  const priority = (index: number) =>
    index === preferredIndex ? 0 : positions[index] === preferred ? 1 : 2;
  const markers = positions
    .map((left, index) => ({ left, index }))
    .sort((a, b) => priority(a.index) - priority(b.index) || a.left - b.left);
  let lanes = 0;
  const marks = markers.map(({ left, index }) => {
    const x = (left * width) / 100;
    const free = rows.findIndex((row) => row.every((other) => Math.abs(other - x) >= 46));
    const row = free < 0 ? rows.length : free;
    rows[row]?.push(x);
    lanes = Math.max(lanes, row + 1);
    return { left, index, row };
  });
  return { marks: marks.sort((a, b) => a.index - b.index), lanes };
}

export function useMarkerLanes(positions: number[], preferredIndex = -1) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setWidth(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  });
  return { ref, ...markerLanes(positions, width, preferredIndex) };
}
