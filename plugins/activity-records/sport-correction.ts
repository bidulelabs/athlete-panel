import {
  isUnresolvedActivitySport,
  sportTypeLabel,
  type Activity,
  type OperationInput,
} from '@athlete-panel/contracts';

type Classification = NonNullable<Activity['importedSport']>;
export type SportCorrectionSelection = OperationInput<'activity-records', 'set-sport'>['selection'];

function classification({ sport, sportSubgroup, sportResolution }: Activity): Classification {
  return { sport, sportSubgroup, sportResolution };
}

function withClassification(
  activity: Activity,
  value: Classification,
  importedSport?: Classification,
): Activity {
  return {
    ...activity,
    sport: value.sport,
    sportSubgroup: value.sportSubgroup,
    sportResolution: value.sportResolution,
    importedSport,
    title:
      activity.provider === 'apple-health'
        ? sportTypeLabel(value.sportSubgroup ?? value.sport)
        : activity.title,
  };
}

function matchesSelection(activity: Activity, selection: NonNullable<SportCorrectionSelection>) {
  return (
    activity.sport === selection.sport &&
    (activity.sportSubgroup ?? null) === selection.sportSubgroup &&
    !isUnresolvedActivitySport(activity)
  );
}

export function correctActivitySport(
  activity: Activity,
  selection: SportCorrectionSelection,
): Activity {
  if (activity.importedSport) {
    const restored = withClassification(activity, activity.importedSport);
    if (!selection || matchesSelection(restored, selection)) return restored;
  }
  if (!selection || matchesSelection(activity, selection)) return activity;
  return withClassification(
    activity,
    { ...selection, sportResolution: 'resolved' },
    activity.importedSport ?? classification(activity),
  );
}

/** Merge before comparing revisions or validating a linked workout, including on Apple source restoration. */
export function preserveSportCorrection(incoming: Activity, previous?: Activity): Activity {
  return previous?.importedSport
    ? withClassification(incoming, classification(previous), classification(incoming))
    : incoming;
}
