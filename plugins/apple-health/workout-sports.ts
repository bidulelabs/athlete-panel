import { sportGroup, type Activity } from '@athlete-panel/contracts';

const sportAliases = new Map([
  ['traditional_strength_training', 'strength_training'],
  ['functional_strength_training', 'strength_training'],
  ['mixed_cardio', 'indoor_cardio'],
  ['tennis', 'tennis_v2'],
  ['rowing', 'rowing_v2'],
  ['cross_country_skiing', 'cross_country_skiing_ws'],
  ['paddle_sports', 'paddling_v2'],
  ['kayaking', 'kayaking_v2'],
  ['wheelchair_walk_pace', 'wheelchair_push_walk'],
  ['wheelchair_run_pace', 'wheelchair_push_run'],
  ['high_intensity_interval_training', 'hiit'],
  ['swim_bike_run', 'multi_sport'],
  ['multisport', 'multi_sport'],
]);
const indoorTypes = new Set(['running', 'cycling', 'rowing']);

export function sportSelection(type: string, indoor: boolean) {
  const key = indoor && indoorTypes.has(type) ? `indoor_${type}` : (sportAliases.get(type) ?? type);
  const group = sportGroup(key)?.typeKey;
  return {
    sport: group ?? type,
    sportSubgroup: group && group !== key ? key : null,
    sportResolution: group ? ('resolved' as const) : ('unresolved' as const),
  };
}

// Only the phone's indoor flag may change classification. In particular,
// the catalog groups outdoor rowing with water sports and indoor rowing with gym work.
export function indoorVariants(a: Activity, b: Activity) {
  const type = a.appleHealth?.workoutType;
  if (!type || !indoorTypes.has(type) || a.importedSport || b.importedSport) return false;
  const outdoor = sportSelection(type, false);
  const indoor = sportSelection(type, true);
  const [outside, inside] = a.sportSubgroup === indoor.sportSubgroup ? [b, a] : [a, b];
  return (
    outside.sport === outdoor.sport &&
    outside.sportSubgroup === outdoor.sportSubgroup &&
    inside.sport === indoor.sport &&
    inside.sportSubgroup === indoor.sportSubgroup
  );
}

// Use the resolved sport family for eligibility, never as the matching key.
// A distance attached to a strength or yoga workout is incidental.
const distanceFamilies = new Set([
  'running',
  'cycling',
  'walking',
  'hiking',
  'swimming',
  'para_sports',
  'winter_sports',
  'water_sports',
  'diving',
]);
const distanceSubgroups = new Set([
  'indoor_rowing',
  'elliptical',
  'stair_climbing',
  'mountaineering',
  'inline_skating',
  'horseback_riding',
  'wind_kite_surfing',
  'whitewater_rafting_kayaking',
  'floor_climbing',
]);

export function distanceSport(a: Activity) {
  return (
    a.sportResolution === 'resolved' &&
    !a.importedSport &&
    (distanceFamilies.has(a.sport) || distanceSubgroups.has(a.sportSubgroup ?? ''))
  );
}
