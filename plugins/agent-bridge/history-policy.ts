import {
  includesAgentDate,
  type HistoryScope,
  type HistoryQuery,
  type HistoryRecord,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
const permissions: Record<string, HistoryScope['categories'][number]> = {
  activities: 'activities',
  health: 'health',
  workouts: 'training',
  plans: 'training',
  notes: 'training',
  events: 'context',
  injuries: 'context',
};
export function historicalCategories(scope: HistoryScope) {
  return Object.keys(permissions).filter(
    (k) => scope.categories.includes(permissions[k]!) && (k !== 'notes' || scope.includeNotes),
  ) as NonNullable<HistoryQuery['category']>[];
}
function redactPrescription(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactPrescription);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'notes' && key !== 'instructions')
      .map(([key, child]) => [key, redactPrescription(child)]),
  );
}
export function sanitizeHistoryRecord(
  r: HistoryRecord,
  scope: HistoryScope,
  datedGrantId?: string,
  recordingDates?: ReadonlyMap<string, string>,
): HistoryRecord {
  if (datedGrantId && (r.category === 'activities' || r.category === 'health')) {
    // Keep distinct health series separable without disclosing provider account IDs.
    const data = { ...r.data, externalId: r.id };
    if (data.source && data.source !== 'unknown')
      data.source = digest(canonical([datedGrantId, data.source]));
    return { ...r, data };
  }
  if (r.category === 'injuries') {
    const data = { ...r.data };
    if (!scope.includeNotes) delete data.notes;
    if (!scope.includeFollowUp || !data.progress) delete data.progress;
    else
      data.progress = data.progress
        .filter((p) => includesAgentDate(scope, p.date))
        .map(({ notes, ...p }) => (scope.includeNotes ? { ...p, notes } : p));
    return { ...r, data };
  }
  if (r.category !== 'workouts') {
    if (scope.includeNotes) return r;
    switch (r.category) {
      case 'plans':
        return { ...r, data: { ...r.data, description: undefined } };
      case 'notes':
        return { ...r, data: { ...r.data, body: undefined } };
      case 'events':
        return { ...r, data: { ...r.data, notes: undefined } };

      default:
        return r;
    }
  }
  return sanitizeWorkout(r, scope, recordingDates);
}
function sanitizeWorkout(
  r: Extract<HistoryRecord, { category: 'workouts' }>,
  scope: HistoryScope,
  recordingDates?: ReadonlyMap<string, string>,
): HistoryRecord {
  const data = { ...r.data };
  const within = (date: string | null | undefined) => includesAgentDate(scope, date);
  if (!scope.includeNotes) {
    delete data.notes;
    delete data.reason;
    delete data.completionNotes;
    if (data.part) data.part = redactPrescription(data.part) as Record<string, unknown>;
  }
  if (
    !scope.categories.includes('training') ||
    !scope.includeFollowUp ||
    !within(data.performedDate)
  ) {
    delete data.feedback;
    delete data.reportedSource;
    delete data.rpe;
  } else {
    if (data.feedback) {
      data.feedback = { ...data.feedback };
      if (!scope.categories.includes('context')) delete data.feedback.injuryId;
      if (!scope.includeNotes) delete data.feedback.limiterNote;
      if (!Object.keys(data.feedback).length) delete data.feedback;
    }
    if (data.performedDate && data.revision && data.completionStatus !== 'skipped')
      data.reportedSource = {
        source: 'workout',
        id: r.id,
        date: data.performedDate,
        revision: data.revision,
        limiters: data.feedback?.limiters ?? null,
      };
  }
  if (!within(data.scheduledDate)) {
    delete data.scheduledDate;
    delete data.durationSeconds;
    delete data.distanceMeters;
    delete data.elevationMeters;
  }
  const completionOutsideScope = Boolean(data.completionStatus && !within(data.performedDate));
  if (!within(data.performedDate)) {
    delete data.performedDate;
    delete data.completionStatus;
    delete data.completionSource;
    delete data.activityId;
    delete data.actualDurationSeconds;
    delete data.actualDistanceMeters;
    delete data.actualElevationGainMeters;
    delete data.rpe;
    delete data.reason;
    delete data.completionNotes;
  }
  if (completionOutsideScope) data.completionStatus = 'unknown';
  if (
    typeof data.completionSource === 'string' &&
    data.completionSource !== 'manual' &&
    (!scope.categories.includes('activities') ||
      (recordingDates &&
        (!data.activityId || recordingDates.get(data.activityId) !== data.performedDate)))
  ) {
    delete data.activityId;
    delete data.actualDurationSeconds;
    delete data.actualDistanceMeters;
    delete data.actualElevationGainMeters;
  }
  return { ...r, data };
}
