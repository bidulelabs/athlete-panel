import type { WorkoutValidator } from '@athlete-panel/contracts';
import { analyzeWorkout, isCyclingWorkout } from './convert';

export default {
  applies: isCyclingWorkout,
  readyLabel: 'Ready for Zwift',
  blockedLabel: 'Zwift export needs changes. You can still save a valid training workout.',
  issues(workout, ftp) {
    const result = analyzeWorkout(workout, ftp);
    return result.ok ? [] : result.issues;
  },
} satisfies WorkoutValidator;
