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
  '/agent': 'all',
  '/settings': 'calendar',
};
const priority = Object.keys(workoutScopes);
export function sortedNavigation<T extends { path: string }>(pages: readonly T[]): T[] {
  return [...pages].sort((a, b) => priority.indexOf(a.path) - priority.indexOf(b.path));
}
