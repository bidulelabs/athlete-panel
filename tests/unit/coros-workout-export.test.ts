import { describe, expect, it } from 'vitest';
import { workoutSchema } from '@athlete-panel/contracts';
import {
  courseFingerprint,
  parseIdInPlan,
  toCorosCourse,
} from '../../plugins/coros/workout-export';

const workout = (values: Record<string, unknown>) =>
  workoutSchema.parse({
    id: '10000000-0000-4000-8000-000000000001',
    revision: 1,
    title: 'Intervals',
    sport: 'running',
    schedule: { kind: 'independent', date: '2026-12-20' },
    ...values,
  });

const course = (values: Record<string, unknown>, ftp: number | null = null) => {
  const result = toCorosCourse(workout(values), ftp);
  if (!('course' in result)) throw new Error(result.unsupported);
  return result.course;
};

describe('COROS workout export', () => {
  it('translates steps, targets and repeats', () => {
    const result = course({
      notes: '**Keep** it easy',
      steps: [
        {
          kind: 'warmup',
          durationSeconds: 600,
          target: { kind: 'heartRateBpm', min: 120, max: 140 },
        },
        {
          kind: 'repeat',
          times: 25,
          steps: [
            {
              kind: 'work',
              distanceMeters: 400,
              target: { kind: 'paceSecondsPerKilometer', min: 230, max: 240 },
            },
            { kind: 'cooldown', endsOnLapButton: true },
          ],
        },
        { kind: 'cooldown', distanceMeters: 1000, target: { kind: 'rpe', min: 2, max: 3 } },
      ],
    });
    expect(result.sportType).toBe(1);
    // Notes are private: only the title and the steps leave for COROS.
    expect(result.courseDescription).toBe(`${result.courseName}, sent by athlete-panel.`);
    expect(JSON.stringify(result)).not.toContain('Keep');
    const sets = [
      {
        sectionType: 2,
        targetType: 1,
        targetValue: 400,
        intensityType: 2,
        intensityValueStart: 230,
        intensityValueEnd: 240,
      },
      { sectionType: 3, targetType: 4 },
    ];
    expect(result.sections).toEqual([
      {
        sectionType: 1,
        targetType: 2,
        targetValue: 600,
        intensityType: 1,
        intensityValueStart: 120,
        intensityValueEnd: 140,
      },
      { intervalGroup: true, repeats: 20, sets },
      { intervalGroup: true, repeats: 5, sets },
      { sectionType: 4, targetType: 1, targetValue: 1000 },
    ]);
  });

  it('turns FTP percentages into watts and drops pace on a bike', () => {
    const result = course(
      {
        sport: 'cycling',
        steps: [
          { kind: 'work', durationSeconds: 300, target: { kind: 'powerPercentFtp', percent: 90 } },
          {
            kind: 'recovery',
            durationSeconds: 120,
            target: { kind: 'paceSecondsPerKilometer', min: 200, max: 220 },
          },
        ],
      },
      250,
    );
    expect(result.sportType).toBe(2);
    expect(result.sections).toEqual([
      {
        sectionType: 2,
        targetType: 2,
        targetValue: 300,
        intensityType: 4,
        intensityValueStart: 225,
        intensityValueEnd: 225,
      },
      { sectionType: 3, targetType: 2, targetValue: 120 },
    ]);
  });

  it('keeps trail running for distance and sends a timed trail as a run', () => {
    expect(course({ sportSubgroup: 'trail_running', distanceMeters: 12000 }).sportType).toBe(5);
    const timed = course({ sportSubgroup: 'trail_running', durationSeconds: 5400 });
    expect(timed.sportType).toBe(1);
    expect(timed.sections).toEqual([{ sectionType: 2, targetType: 2, targetValue: 5400 }]);
  });

  it('refuses sports COROS cannot schedule', () => {
    expect(
      toCorosCourse(
        workout({ sport: 'fitness_equipment', sportSubgroup: 'strength_training' }),
        null,
      ),
    ).toHaveProperty('unsupported');
    expect(
      toCorosCourse(workout({ sport: 'swimming', sportSubgroup: 'lap_swimming' }), null),
    ).toHaveProperty('unsupported');
  });

  it('changes the fingerprint with the date or the course', () => {
    const value = course({ durationSeconds: 1800 });
    expect(courseFingerprint('2026-12-20', value)).toBe(courseFingerprint('2026-12-20', value));
    expect(courseFingerprint('2026-12-21', value)).not.toBe(courseFingerprint('2026-12-20', value));
  });

  it('reads idInPlan from JSON or text results', () => {
    expect(parseIdInPlan('{"idInPlan":"481516234200001"}')).toBe('481516234200001');
    expect(parseIdInPlan('Created. idInPlan: 42')).toBe('42');
    expect(parseIdInPlan('Created.')).toBeNull();
  });
});
