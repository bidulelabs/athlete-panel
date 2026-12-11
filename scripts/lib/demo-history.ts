import { randomUUID } from 'node:crypto';
import {
  activitySchema,
  healthRecordSchema,
  type Activity,
  type HealthRecord,
} from '../../packages/contracts/src';

export const DEMO_HISTORY_DAYS = 56;

export function addUtcDays(date: string, delta: number): string {
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + delta);
  return next.toISOString().slice(0, 10);
}

function dayMetrics(index: number, totalDays: number) {
  const wave = Math.sin((index * 2 * Math.PI) / 14);
  const micro = Math.cos((index * 2 * Math.PI) / 5);
  const recentBuildLoad = index >= totalDays - 5 ? 1 : 0;
  return [
    ['sleepDurationSeconds', Math.round(27000 + wave * 1800 + micro * 900 - recentBuildLoad * 600)],
    ['sleepScore', Math.round(80 + wave * 5 + micro * 3 - recentBuildLoad * 2)],
    ['restingHeartRateBpm', Math.round(49 - wave * 1.4 + micro * 0.8 + recentBuildLoad * 1.5)],
    ['hrvMilliseconds', Math.round(58 + wave * 5 + micro * 3 - recentBuildLoad * 4)],
    ['steps', Math.round(8800 + ((index * 1733) % 5200))],
    ['stress', Math.round(28 - wave * 4 + micro * 3 + recentBuildLoad * 4)],
    ['bodyBattery', Math.round(74 + wave * 7 + micro * 5 - recentBuildLoad * 6)],
  ] as const;
}

export function buildDemoHealthRecords(today: string, days = DEMO_HISTORY_DAYS): HealthRecord[] {
  const records: HealthRecord[] = [];
  for (let index = 0; index < days; index++) {
    const localDate = addUtcDays(today, index - (days - 1));
    for (const [metric, value] of dayMetrics(index, days)) {
      records.push(
        healthRecordSchema.parse({
          id: randomUUID(),
          revision: 1,
          provider: 'garmin',
          externalId: `synthetic:${metric}:${localDate}`,
          metric,
          localDate,
          measuredAt: null,
          value,
        }),
      );
    }
  }
  return records;
}

export type LinkedActivityKey =
  'thresholdPast' | 'trailClimbPast' | 'steadyRidePast' | 'ridgeRehearsal';

export type DemoActivityEntry = {
  record: Activity;
  linkedKey?: LinkedActivityKey;
};

type ActivityTemplate = {
  title: string;
  sport: 'running' | 'cycling';
  sportSubgroup: 'street_running' | 'trail_running' | 'road_biking' | 'indoor_cycling';
  durationSeconds: number;
  distanceMeters: number;
  elevationMeters: number;
  averageHeartRateBpm: number;
  startHourUtc: string;
};

const WEEKLY_TEMPLATES: Partial<Record<number, ActivityTemplate>> = {
  1: {
    title: 'Morning endurance ride',
    sport: 'cycling',
    sportSubgroup: 'road_biking',
    durationSeconds: 4500,
    distanceMeters: 36500,
    elevationMeters: 340,
    averageHeartRateBpm: 136,
    startHourUtc: '06:30:00Z',
  },
  2: {
    title: 'Threshold trainer session',
    sport: 'cycling',
    sportSubgroup: 'indoor_cycling',
    durationSeconds: 3600,
    distanceMeters: 31000,
    elevationMeters: 180,
    averageHeartRateBpm: 155,
    startHourUtc: '06:45:00Z',
  },
  4: {
    title: 'River path run',
    sport: 'running',
    sportSubgroup: 'street_running',
    durationSeconds: 2820,
    distanceMeters: 8600,
    elevationMeters: 95,
    averageHeartRateBpm: 141,
    startHourUtc: '07:00:00Z',
  },
  5: {
    title: 'Forest singletrack run',
    sport: 'running',
    sportSubgroup: 'trail_running',
    durationSeconds: 4020,
    distanceMeters: 11800,
    elevationMeters: 420,
    averageHeartRateBpm: 150,
    startHourUtc: '06:50:00Z',
  },
  6: {
    title: 'Rolling ridge trail run',
    sport: 'running',
    sportSubgroup: 'trail_running',
    durationSeconds: 6180,
    distanceMeters: 17400,
    elevationMeters: 690,
    averageHeartRateBpm: 147,
    startHourUtc: '07:30:00Z',
  },
  0: {
    title: 'Valley endurance ride',
    sport: 'cycling',
    sportSubgroup: 'road_biking',
    durationSeconds: 6900,
    distanceMeters: 56000,
    elevationMeters: 740,
    averageHeartRateBpm: 139,
    startHourUtc: '08:00:00Z',
  },
};

function makeActivity(localDate: string, spec: ActivityTemplate): Activity {
  return activitySchema.parse({
    id: randomUUID(),
    revision: 1,
    provider: 'garmin',
    externalId: `synthetic:activity:${localDate}`,
    title: spec.title,
    sport: spec.sport,
    sportSubgroup: spec.sportSubgroup,
    sportResolution: 'resolved',
    startedAt: `${localDate}T${spec.startHourUtc}`,
    localDate,
    dateSource: 'provider',
    durationSeconds: spec.durationSeconds,
    distanceMeters: spec.distanceMeters,
    elevationMeters: spec.elevationMeters,
    elevationLossMeters: Math.max(0, spec.elevationMeters - 10),
    averageHeartRateBpm: spec.averageHeartRateBpm,
    maxHeartRateBpm: Math.min(186, spec.averageHeartRateBpm + 19),
  });
}

function linkedPublicDemoOverrides(
  day: (offset: number) => string,
): Map<string, { linkedKey: LinkedActivityKey; template: ActivityTemplate }> {
  return new Map([
    [
      day(-12),
      {
        linkedKey: 'thresholdPast',
        template: {
          title: 'Threshold intervals',
          sport: 'cycling',
          sportSubgroup: 'indoor_cycling',
          durationSeconds: 3660,
          distanceMeters: 32400,
          elevationMeters: 210,
          averageHeartRateBpm: 157,
          startHourUtc: '06:45:00Z',
        },
      },
    ],
    [
      day(-9),
      {
        linkedKey: 'trailClimbPast',
        template: {
          title: 'Trail climb progression',
          sport: 'running',
          sportSubgroup: 'trail_running',
          durationSeconds: 4620,
          distanceMeters: 13800,
          elevationMeters: 510,
          averageHeartRateBpm: 152,
          startHourUtc: '06:50:00Z',
        },
      },
    ],
    [
      day(-6),
      {
        linkedKey: 'steadyRidePast',
        template: {
          title: 'Steady road ride',
          sport: 'cycling',
          sportSubgroup: 'road_biking',
          durationSeconds: 4080,
          distanceMeters: 35200,
          elevationMeters: 420,
          averageHeartRateBpm: 142,
          startHourUtc: '06:40:00Z',
        },
      },
    ],
    [
      day(-2),
      {
        linkedKey: 'ridgeRehearsal',
        template: {
          title: 'Long ridge rehearsal run',
          sport: 'running',
          sportSubgroup: 'trail_running',
          durationSeconds: 7680,
          distanceMeters: 21800,
          elevationMeters: 890,
          averageHeartRateBpm: 149,
          startHourUtc: '07:20:00Z',
        },
      },
    ],
  ]);
}

function scaledTemplate(template: ActivityTemplate, dayIndex: number, totalDays: number) {
  // Progressive base -> build ramp across the 8-week history window.
  const progress = dayIndex / Math.max(1, totalDays - 1);
  const scale = 0.84 + progress * 0.28 + ((dayIndex % 3) - 1) * 0.04;
  return {
    ...template,
    durationSeconds: Math.round((template.durationSeconds * scale) / 60) * 60,
    distanceMeters: Math.round((template.distanceMeters * scale) / 100) * 100,
    elevationMeters: Math.round((template.elevationMeters * scale) / 10) * 10,
    averageHeartRateBpm: Math.round(template.averageHeartRateBpm + (progress - 0.5) * 4),
  };
}

export function buildDemoActivities({
  today,
  day,
  days = DEMO_HISTORY_DAYS,
  publicDemo,
}: {
  today: string;
  day: (offset: number) => string;
  days?: number;
  publicDemo: boolean;
}): DemoActivityEntry[] {
  const overrides = publicDemo ? linkedPublicDemoOverrides(day) : new Map();
  const entries: DemoActivityEntry[] = [];
  for (let index = 0; index < days; index++) {
    const localDate = addUtcDays(today, index - (days - 1));
    const override = overrides.get(localDate);
    if (override) {
      entries.push({
        record: makeActivity(localDate, override.template),
        linkedKey: override.linkedKey,
      });
      continue;
    }
    const weekday = new Date(`${localDate}T12:00:00Z`).getUTCDay();
    const weekNumber = Math.floor(index / 7);
    // Keep Wednesday as recovery/strength and alternate Friday/Monday so load varies naturally.
    if (weekday === 3) continue;
    if (weekday === 5 && weekNumber % 2 === 0) continue;
    if (weekday === 1 && weekNumber % 3 === 1) continue;
    const template = WEEKLY_TEMPLATES[weekday];
    if (!template) continue;
    entries.push({ record: makeActivity(localDate, scaledTemplate(template, index, days)) });
  }
  return entries;
}
