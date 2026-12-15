import { defaultCoachingPreferences, profileSchema, type Command } from '@athlete-panel/contracts';
import type { CommandContext } from '../context';
import { fail } from '../errors';

export function handleProfile(
  context: CommandContext,
  command: Extract<Command, { action: 'profile.set' | 'coachingPreferences.update' }>,
): void {
  const { state } = context;
  switch (command.action) {
    case 'coachingPreferences.update': {
      const profile = state.profile;
      if (!profile) fail('NOT_FOUND', 'Save your athlete profile first.');
      if (command.expectedRevision !== profile.revision)
        fail('STALE_REVISION', 'Profile changed. Reload before saving.');
      profile.coachingPreferences = {
        ...defaultCoachingPreferences,
        ...profile.coachingPreferences,
        ...command.values,
      };
      break;
    }
    case 'profile.set': {
      const currentRevision = state.profile?.revision ?? null;
      if (command.expectedRevision !== currentRevision)
        fail('STALE_REVISION', 'Profile changed. Reload before saving.');
      state.profile = profileSchema.parse({
        ...state.profile,
        ...command.values,
        id: 'owner',
        revision: currentRevision ?? 1,
      });
      const { restingHeartRateBpm, maxHeartRateBpm } = state.profile;
      if (restingHeartRateBpm && maxHeartRateBpm && restingHeartRateBpm >= maxHeartRateBpm)
        fail('INVALID_HEART_RATE', 'Resting heart rate must be lower than maximum heart rate.');
      break;
    }
  }
}
