import type { WorkspaceWorkoutScope } from '@athlete-panel/contracts';

export const workoutScopes: Record<string, WorkspaceWorkoutScope> = {
  '/calendar': 'calendar',
  '/charts': 'calendar',
  '/plans': 'plans',
  '/races': 'all',
  '/activities': 'all',
  '/health': 'calendar',
  '/trainer': 'all',
  '/garmin': 'calendar',
  '/apple-health': 'calendar',
  '/coros': 'calendar',
  '/igpsport': 'calendar',
  '/agent': 'all',
  '/settings': 'calendar',
};
const priority = Object.keys(workoutScopes);
const rank = (path: string) => {
  const index = priority.indexOf(path);
  return index === -1 ? priority.length : index;
};
export function sortedNavigation<T extends { path: string }>(pages: readonly T[]): T[] {
  return [...pages].sort((a, b) => rank(a.path) - rank(b.path));
}
