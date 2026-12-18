import type { Attachment, WorkspaceState } from '@athlete-panel/contracts';
import {
  addDays,
  localDate,
  resolveWeekStartsOn,
  startOfWeek,
} from '@athlete-panel/ui/calendar-dates';
import { effectiveDate, reviewWorkout } from '../../training/public/shared';

/** An unlabelled saved copy may come from the shared demo, even on a standalone offline page. */
export function restrictSavedLinks(liveDemo: boolean, savedDemo?: boolean) {
  return liveDemo || savedDemo !== false;
}

export function offlineRange(profile: WorkspaceState['profile'], now: Date, locale: string) {
  const week = startOfWeek(
    localDate(now, profile?.timezone),
    resolveWeekStartsOn(profile?.weekStartsOnPreference, locale),
  );
  return { from: addDays(week, -14), to: addDays(week, 20) };
}

/** Project only scheduled prescriptions from a workspace read that covers the saved range. */
export function offlineSnapshot(
  data: WorkspaceState,
  now: Date,
  locale: string,
  expiresAt: number,
  publicDemo: boolean,
) {
  const range = offlineRange(data.profile, now, locale);
  const workouts = data.workouts.flatMap((workout) => {
    const date = effectiveDate(workout, data.plans);
    return date && date >= range.from && date <= range.to ? [{ workout, date }] : [];
  });
  workouts.sort((a, b) => a.date.localeCompare(b.date) || a.workout.order - b.workout.order);
  return {
    ...range,
    publicDemo,
    savedAt: now.getTime(),
    expiresAt,
    units: data.profile?.units ?? 'metric',
    timezone: data.profile?.timezone,
    workouts: workouts.map(({ workout, date }) => ({
      ...reviewWorkout(workout, data.profile?.equipmentPreferences),
      date,
    })),
  };
}

export type OfflineCalendar = ReturnType<typeof offlineSnapshot> & {
  files?: Attachment[];
  ready?: string[];
  filesUnknown?: boolean;
};
export type OfflineCalendarInfo = Pick<
  OfflineCalendar,
  'from' | 'to' | 'savedAt' | 'expiresAt' | 'ready' | 'files' | 'filesUnknown'
>;
