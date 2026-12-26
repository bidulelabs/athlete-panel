// Stable device order for both the activity details and benchmark citations.
export function recordingLaps(lapIndex: readonly (number | null)[] | null) {
  const groups = new Map<number, number[]>();
  lapIndex?.forEach((lap, index) => {
    if (lap === null) return;
    const group = groups.get(lap) ?? [];
    group.push(index);
    groups.set(lap, group);
  });
  return [...groups.keys()].sort((a, b) => a - b).map((lap) => groups.get(lap)!);
}
