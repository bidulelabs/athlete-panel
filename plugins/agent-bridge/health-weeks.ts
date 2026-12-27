import { healthMetricSchema, type HealthRecord, type Profile } from '../../packages/contracts/src';
import { addDays } from '../training/public/shared';
import { latestDailyHealth, mostRecordedHealthProvider } from '../activity-records/public/shared';
import { resolveWeekStartsOn, startOfWeek } from '../../packages/ui/src/calendar-dates';

const earlierDate = (a: string, b: string) => (a < b ? a : b);
const daysInRange = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 86400000 + 1;

function weeklyAverages(records: HealthRecord[]) {
  const latestRecords = latestDailyHealth(records);
  return Object.fromEntries(
    healthMetricSchema.options.map((metric) => {
      const measured = latestRecords.filter((r) => r.metric === metric && r.value !== null);
      // Two watches measure differently: a week is averaged from one of them only.
      const provider = mostRecordedHealthProvider(measured);
      const recordsWithValue = measured.filter((r) => r.provider === provider);
      const values = recordsWithValue
        .filter(
          (r) => recordsWithValue.filter((other) => other.localDate === r.localDate).length === 1,
        )
        .map((r) => r.value!);
      const average = values.length
        ? Math.round(values.reduce((total, value) => total + value, 0) / values.length)
        : null;
      return [metric, { average, days: values.length, provider }];
    }),
  );
}

export function recentHealthAndWeeklyAverages(
  context: { profile: Profile | null; health: HealthRecord[] },
  scope: { from: string; to: string },
  today: string,
  originals?: HealthRecord[],
) {
  // Keep account identity for deduplication only. Take the approved IDs from
  // the redacted projection and never return original daily rows.
  const byId = originals && new Map(originals.map((r) => [r.id, r]));
  const weeklyRecords = byId ? context.health.map((r) => byId.get(r.id) ?? r) : context.health;
  const firstDailyDate = addDays(today, -6);
  const lastWeeklyDate = earlierDate(addDays(firstDailyDate, -1), scope.to);
  const weekStartsOn = resolveWeekStartsOn(context.profile?.weekStartsOnPreference);
  const healthWeeks = [];
  for (let from = scope.from; from <= lastWeeklyDate;) {
    const to = earlierDate(addDays(startOfWeek(from, weekStartsOn), 6), lastWeeklyDate);
    healthWeeks.push({
      from,
      to,
      days: daysInRange(from, to),
      metrics: weeklyAverages(
        weeklyRecords.filter((r) => r.localDate >= from && r.localDate <= to),
      ),
    });
    from = addDays(to, 1);
  }
  return {
    health: context.health.filter((r) => r.localDate >= firstDailyDate),
    healthWeeks,
  };
}
