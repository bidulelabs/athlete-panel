export {
  readConditions,
  projectConditions,
  changeConditions,
  assertConditionAccess,
} from '../effort-conditions';
import type { Transaction } from '../../../packages/host/src/db';
import { activeImportedActivitiesByField, importedActivitiesById } from '../imported-activities';

export * from '../history';
export { compareActivityAttempts, ownerActivityComparison } from '../activity-attempts';
export {
  readActivityComparison,
  activityComparisonOptions,
  activityComparisonRevision,
  allowedAttemptRecordings,
  assertAttemptAccess,
} from '../activity-comparison';
export { visibleRaceActivities, activitiesOnRaceDates } from '../imported-activities';
export {
  savePowerStream,
  removePowerRecordings,
  readPowerCurves,
  readPowerStream,
  countCyclingRides,
  activityIdsWithPower,
  listCyclingRidesWithRoute,
  listCyclingRidesWithRouteAndPower,
} from '../power-repository';
export { powerProfileFrom, predictPower } from '../power-model';
export { LATE_UPLOAD_DAYS, enqueueLateUploadCheckOncePerDay } from '../late-uploads';
export { preserveSportCorrection } from '../sport-correction';
export { pairImportedGarminRides } from '../automatic-ride-links';
export { reconcileTrainerMatches } from '../trainer-reconciliation';
export { activeImportedActivitiesByField, importedActivitiesById };
export {
  reviewedRecordingIds,
  listActivitiesWithRoute,
  savedActivityRouteIds,
  readActivityRoute,
  saveActivityRoute,
  removeActivityRoutes,
  type StoredImportedActivity,
  type StoredImportedActivity as StoredAppleActivity,
} from '../imported-activities';

/** @deprecated Use importedActivitiesById with the provider that owns the IDs. */
export function appleActivitiesById(tx: Transaction, ids: string[]) {
  return importedActivitiesById(tx, 'apple-health', ids);
}

/** @deprecated Use activeImportedActivitiesByField with the provider's recording-source field. */
export function appleActivitiesForSource(tx: Transaction, source: string) {
  return activeImportedActivitiesByField(
    tx,
    'apple-health',
    ['appleHealth', 'recordingSource'],
    source,
  );
}
export {
  bindRecording,
  cachedGarminRecording,
  uncachedGarminTrackDigests,
  recordingMetadata,
  recordingMetadataById,
  recordedMeasurements,
  garminRecordingKey,
} from '../race-recordings';
export { alignedSections, routeIndex } from '../comparison-overlap';
export { benchmarkEfforts } from '../benchmark-efforts';
export { readActivitySamples } from '../activity-samples';
