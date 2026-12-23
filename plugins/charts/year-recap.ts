import {
  addCalendarYears,
  isUnresolvedActivitySport,
  type ChartsYearRecap,
  type ChartsYearRecapInput,
  type SportSelection,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import {
  addDays,
  mondayOf,
  summarizeRange,
  raceStatus,
  reviewedRaceSeconds,
} from '../training/public/shared';

type RecordedSession = {
  date: string;
  title: string;
  sport: string;
  durationSeconds: number | null;
  distanceMeters: number | null;
  elevationMeters: number | null;
};

const sportKey = (item: SportSelection) =>
  item.sport && !isUnresolvedActivitySport(item) ? item.sport : 'other';

function recordedSessionsBetween(
  state: WorkspaceState,
  startDate: string,
  endDate: string,
): RecordedSession[] {
  const activitiesById = new Map(state.activities.map((activity) => [activity.id, activity]));
  const workoutsById = new Map(state.workouts.map((workout) => [workout.id, workout]));
  return summarizeRange(state, { startDate, endDate }).recordedSessions.map((session) => {
    const activity = session.kind === 'activity' ? activitiesById.get(session.id)! : null;
    const workout = activity ? null : workoutsById.get(session.id)!;
    return {
      date: session.localDate,
      title: session.title,
      sport: sportKey(activity ?? workout!),
      durationSeconds: session.durationSeconds,
      distanceMeters: activity ? activity.distanceMeters : workout!.completion!.distanceMeters,
      elevationMeters: activity
        ? activity.elevationMeters
        : (workout!.completion!.elevationGainMeters ?? null),
    };
  });
}

const sumKnown = (values: (number | null)[]) => {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
};

const totalsOf = (sessions: RecordedSession[]) => ({
  sessions: sessions.length,
  activeDays: new Set(sessions.map((session) => session.date)).size,
  durationSeconds: sumKnown(sessions.map((session) => session.durationSeconds)),
  distanceMeters: sumKnown(sessions.map((session) => session.distanceMeters)),
  elevationMeters: sumKnown(sessions.map((session) => session.elevationMeters)),
});

function sportsOf(sessions: RecordedSession[]) {
  const sessionsBySport = new Map<string, RecordedSession[]>();
  for (const session of sessions) {
    const sportSessions = sessionsBySport.get(session.sport) ?? [];
    sportSessions.push(session);
    sessionsBySport.set(session.sport, sportSessions);
  }
  return [...sessionsBySport]
    .map(([sport, sportSessions]) => {
      const { sessions, durationSeconds, distanceMeters, elevationMeters } =
        totalsOf(sportSessions);
      return { sport, sessions, durationSeconds, distanceMeters, elevationMeters };
    })
    .sort(
      (a, b) =>
        (b.durationSeconds ?? 0) - (a.durationSeconds ?? 0) ||
        b.sessions - a.sessions ||
        a.sport.localeCompare(b.sport),
    );
}

function secondsByDate(sessions: RecordedSession[]) {
  const seconds = new Map<string, number>();
  for (const session of sessions)
    seconds.set(session.date, (seconds.get(session.date) ?? 0) + (session.durationSeconds ?? 0));
  return seconds;
}

function heatmapDays(seconds: Map<string, number>) {
  const worked = [...seconds.values()].filter((value) => value > 0);
  return [...seconds]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, durationSeconds]) => ({
      date,
      durationSeconds,
      level:
        1 +
        Math.floor(
          (4 * worked.filter((value) => value < durationSeconds).length) / (worked.length || 1),
        ),
    }));
}

function largest<Item>(items: Item[], measure: (item: Item) => number | null) {
  let best: Item | null = null;
  let bestValue = 0;
  for (const item of items) {
    const value = measure(item);
    if (value !== null && value > bestValue) {
      best = item;
      bestValue = value;
    }
  }
  return best;
}

function longestStreakOf(dates: string[]) {
  let longest: { days: number; firstDay: string; lastDay: string } | null = null;
  let firstDay = dates[0]!;
  for (const [index, date] of dates.entries()) {
    if (index > 0 && date !== addDays(dates[index - 1]!, 1)) firstDay = date;
    const days = (Date.parse(date) - Date.parse(firstDay)) / 86400000 + 1;
    if (days >= 2 && days > (longest?.days ?? 0)) longest = { days, firstDay, lastDay: date };
  }
  return longest;
}

function recordWeekOf(sessions: RecordedSession[]) {
  const weeks = new Map<string, { durationSeconds: number; sessions: number }>();
  for (const session of sessions) {
    const weekStart = mondayOf(session.date);
    const week = weeks.get(weekStart) ?? { durationSeconds: 0, sessions: 0 };
    weeks.set(weekStart, {
      durationSeconds: week.durationSeconds + (session.durationSeconds ?? 0),
      sessions: week.sessions + 1,
    });
  }
  const record = largest([...weeks], ([, week]) => week.durationSeconds);
  return record && { weekStart: record[0], ...record[1] };
}

export function chartsYearRecap(
  state: WorkspaceState,
  { year, lastDay }: ChartsYearRecapInput,
): ChartsYearRecap {
  const firstDay = `${year}-01-01`;
  const sessions = recordedSessionsBetween(state, firstDay, lastDay);
  const previousYearSessions = recordedSessionsBetween(
    state,
    `${year - 1}-01-01`,
    addCalendarYears(lastDay, -1),
  );
  const seconds = secondsByDate(sessions);
  const longestRun = largest(
    sessions.filter((session) => session.sport === 'running'),
    (session) => session.distanceMeters,
  );
  const longestOuting = largest(sessions, (session) => session.durationSeconds);
  const biggestClimb = largest(sessions, (session) => session.elevationMeters);
  const recordWeek = recordWeekOf(sessions);
  return {
    totals: totalsOf(sessions),
    previousYearTotals: previousYearSessions.length ? totalsOf(previousYearSessions) : null,
    sports: sportsOf(sessions),
    days: heatmapDays(seconds),
    highlights: {
      longestRun: longestRun && {
        date: longestRun.date,
        title: longestRun.title,
        distanceMeters: longestRun.distanceMeters!,
        durationSeconds: longestRun.durationSeconds,
      },
      longestOuting: longestOuting && {
        date: longestOuting.date,
        title: longestOuting.title,
        sport: longestOuting.sport,
        durationSeconds: longestOuting.durationSeconds!,
      },
      biggestClimb: biggestClimb && {
        date: biggestClimb.date,
        title: biggestClimb.title,
        elevationMeters: biggestClimb.elevationMeters!,
      },
      recordWeek,
      longestStreak: longestStreakOf([...seconds.keys()].sort()),
    },
    races: state.events
      .filter((event) => event.kind === 'race' && event.date >= firstDay && event.date <= lastDay)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
      .map(({ id, date, title }) => {
        const review = state.raceReviews.find((r) => r.eventId === id && r.raceDate === date);
        const finishedActivity = raceStatus(review) === 'finished' ? review?.activity : null;
        const elapsed = review?.officialSeconds ?? reviewedRaceSeconds(review);
        return {
          id,
          date,
          title,
          result:
            finishedActivity || elapsed !== null
              ? {
                  ...(review?.officialSeconds ? { official: true as const } : {}),
                  durationSeconds: elapsed ?? finishedActivity?.durationSeconds ?? null,
                  distanceMeters: finishedActivity?.distanceMeters ?? null,
                  elevationMeters: finishedActivity?.elevationGainMeters ?? null,
                }
              : null,
        };
      }),
  };
}
