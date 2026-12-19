import {
  defaultCoachingPreferences,
  profileSchema,
  type Command,
  type Profile,
} from '@athlete-panel/contracts';
import type { CommandContext } from '../context';
import { fail } from '../errors';

type ThresholdName = keyof NonNullable<Profile['thresholdSources']>;
const thresholdValues: Record<ThresholdName, (profile: Profile) => unknown> = {
  maxHeartRate: (profile) => profile.maxHeartRateBpm ?? null,
  restingHeartRate: (profile) => profile.restingHeartRateBpm ?? null,
  heartRateZones: (profile) => profile.heartRateZones,
};
const hasThresholdValue = (profile: Profile, name: ThresholdName) =>
  name === 'heartRateZones'
    ? profile.heartRateZones.cycling.length + profile.heartRateZones.running.length > 0
    : thresholdValues[name](profile) !== null;
function withoutChangedValues(
  sources: NonNullable<Profile['thresholdSources']>,
  previous: Profile,
  next: Profile,
) {
  return Object.fromEntries(
    (Object.entries(sources) as [ThresholdName, unknown][]).filter(
      ([name]) =>
        JSON.stringify(thresholdValues[name](previous)) ===
        JSON.stringify(thresholdValues[name](next)),
    ),
  );
}

export function handleProfile(
  context: CommandContext,
  command: Extract<
    Command,
    { action: 'profile.set' | 'coachingPreferences.update' | 'equipmentPreferences.update' }
  >,
): void {
  const { state } = context;
  switch (command.action) {
    case 'equipmentPreferences.update':
    case 'coachingPreferences.update': {
      const profile = state.profile;
      if (!profile) fail('NOT_FOUND', 'Save your athlete profile first.');
      if (command.expectedRevision !== profile.revision)
        fail('STALE_REVISION', 'Profile changed. Reload before saving.');
      if (command.action === 'equipmentPreferences.update') {
        if (
          profile.equipmentPreferences?.locations.some(
            (l) => !command.values.locations.some((next) => next.id === l.id),
          )
        )
          fail(
            'INVALID_LOCATION',
            'Archive existing locations to keep previous workout references.',
          );
        profile.equipmentPreferences = command.values;
        break;
      }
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
      const previousProfile = state.profile;
      state.profile = profileSchema.parse({
        ...previousProfile,
        ...command.values,
        id: 'owner',
        revision: currentRevision ?? 1,
      });
      const { restingHeartRateBpm, maxHeartRateBpm } = state.profile;
      if (restingHeartRateBpm && maxHeartRateBpm && restingHeartRateBpm >= maxHeartRateBpm)
        fail('INVALID_HEART_RATE', 'Resting heart rate must be lower than maximum heart rate.');
      if (previousProfile?.thresholdSources && !('thresholdSources' in command.values))
        state.profile.thresholdSources = withoutChangedValues(
          previousProfile.thresholdSources,
          previousProfile,
          state.profile,
        );
      const sources = state.profile.thresholdSources;
      if (sources && Object.keys(sources).length === 0) delete state.profile.thresholdSources;
      if (
        sources &&
        (Object.keys(sources) as (keyof typeof sources)[]).some(
          (name) => !hasThresholdValue(state.profile!, name),
        )
      )
        fail('INVALID_THRESHOLD_SOURCE', 'Record a source only for a value that is set.');
      break;
    }
  }
}
