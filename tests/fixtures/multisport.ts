import { activitySchema, workoutSchema } from '@athlete-panel/contracts';
import { historyId } from './historical';

export const loadWeek = '2026-02-16';
const rows = [
  ['16', 'River path run', 'running', null, 35, 45, 6200, 25, 20, null, 'easy', 3],
  ['17', 'Indoor endurance', 'cycling', 'indoor_cycling', 90, 75, 42000, 0, 0, 125, 'easy', 4],
  [
    '18',
    'Trail strength & stability',
    'fitness_equipment',
    'strength_training',
    45,
    45,
    null,
    0,
    null,
    null,
    'as expected',
    6,
  ],
  ['19', 'Hill repeats', 'running', 'trail_running', 55, 105, 8600, 305, 300, 162, 'hard', 8],
  [
    '21',
    'North ridge tour',
    'winter_sports',
    'backcountry_skiing',
    150,
    135,
    13200,
    1090,
    1070,
    141,
    'as expected',
    6,
  ],
  ['22', 'Valley spin', 'cycling', null, 60, 45, 27500, 320, 315, 135, 'easy', 4],
  ['10', 'Long descent', 'running', null, 110, 110, 17000, 1120, 860, 153, 'as expected', 5],
] as const;
export function sportFixture() {
  const activities = rows.flatMap(
    (
      [
        day,
        title,
        sport,
        sportSubgroup,
        minutes,
        ,
        distanceMeters,
        elevationMeters,
        elevationLossMeters,
        averageHeartRateBpm,
      ],
      i,
    ) => {
      if (i === 2) return [];
      const localDate = '2026-02-' + day;
      return [
        activitySchema.parse({
          id: historyId(5410 + i),
          revision: 1,
          externalId: 'sport-' + i,
          provider: i === 0 ? 'apple-health' : 'garmin',
          title,
          sport,
          sportSubgroup,
          localDate,
          dateSource: 'provider',
          startedAt: localDate + 'T08:00:00Z',
          durationSeconds: minutes * 60,
          distanceMeters,
          elevationMeters,
          elevationLossMeters,
          averageHeartRateBpm,
          ...(i === 3 && { heartRateZoneSeconds: [0, null, 0, 1100, 300] }),
        }),
      ];
    },
  );
  const workouts = rows.map(
    (
      [
        day,
        title,
        sport,
        sportSubgroup,
        minutes,
        planned,
        distanceMeters,
        elevationGainMeters,
        ,
        ,
        feeling,
        rpe,
      ],
      i,
    ) => {
      const date = '2026-02-' + day;
      const a = activities.find((a) => a.localDate === date);
      return workoutSchema.parse({
        id: historyId(54100 + i),
        revision: 1,
        schedule: { kind: 'independent', date },
        title,
        sport,
        sportSubgroup,
        durationSeconds: planned * 60,
        distanceMeters: i === 0 ? 8000 : i === 3 ? 16000 : distanceMeters,
        completion: {
          status: 'completed',
          source: a?.provider ?? 'manual',
          activityId: a?.id ?? null,
          performedDate: date,
          durationSeconds: minutes * 60,
          distanceMeters,
          feedback: { feeling },
          rpe,
          ...(!a && {
            elevationGainMeters,
            strengthSets: {
              'slot-1': { exerciseName: 'Step-up', reps: [10, 9, 8, null] },
              'slot-2': { exerciseName: 'Row', reps: [10, 10, 9] },
            },
          }),
        },
      });
    },
  );
  return { workouts, activities };
}
