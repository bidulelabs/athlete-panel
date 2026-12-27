import { activityProviderLabel, type ActivityProvider } from '@athlete-panel/contracts';

/** Human-readable audit heading; subject selection belongs to the training read service. */
export function auditTitle(summary: string, subject?: string, provider?: ActivityProvider) {
  if (summary.startsWith('Undo:')) return 'Reverted training changes';
  if (summary.includes('objectiveReport.')) return 'Recorded objective follow-up';
  if (summary.includes('objective.')) return 'Updated phase objective';
  if (summary.includes('benchmark.')) return 'Updated benchmark';
  if (summary === 'workout.reorder') return 'Reordered workouts';
  if (summary === 'profile.set') return 'Updated your profile';
  const verbs: Record<string, string> = {
    create: 'Created',
    update: 'Updated',
    delete: 'Deleted',
    duplicate: 'Duplicated',
    complete: 'Logged',
    logStrengthLoads: 'Logged weights for',
    clearCompletion: 'Cleared completion for',
    link: 'Linked an activity to',
    autoLink: `Automatically linked ${provider ? activityProviderLabel(provider) : 'an'} activity to`,
    unlink: 'Unlinked an activity from',
    setSport: 'Corrected the sport for',
    correctSport: 'Corrected the workout sport for',
    resetSport: 'Restored the imported sport for',
  };
  const verb = verbs[summary.split('.')[1] ?? ''];
  if (verb && subject) return `${verb} ${subject}`;
  return summary.trim() && !/\b(?:profile|plan|workout|note|event|injury)\.[a-zA-Z]+/.test(summary)
    ? summary
    : 'Updated training';
}
