import { describe, expect, it } from 'vitest';
import { normalizeWorkout } from '../../plugins/apple-health/normalize';
import { originalsForStravaCopies } from '../../plugins/apple-health/workout-copies';
import { appleWorkout, appleWorkoutDate } from '../fixtures/apple-health';

function recording(id: number, fonte: string, values: Record<string, unknown> = {}) {
  const { uuid, facts } = normalizeWorkout(appleWorkout(id, { fonte, ...values }), 'UTC')!;
  return { id: uuid, revision: 1, ...facts };
}

describe('Strava copies in Apple Health', () => {
  const watch = recording(1, 'Watchletic');
  const copy = recording(2, 'Strava');
  const start = (time: string) => `${appleWorkoutDate}T${time}Z`;

  it.each(['Watchletic', 'Apple Watch', 'Garmin Connect', 'WorkOutDoors', 'A new recording app'])(
    'prefers %s to Strava without an app allowlist',
    (name) => {
      const original = recording(1, name);
      expect(originalsForStravaCopies([copy, original])).toEqual(new Map([[copy.id, original]]));
    },
  );

  it('only treats an exact Strava label as a copy and never merges other apps together', () => {
    const other = recording(3, 'Garmin Connect');
    const named = recording(4, 'Strava companion');
    expect(originalsForStravaCopies([watch, other, named]).size).toBe(0);
    expect(originalsForStravaCopies([copy, recording(3, ' STRAVA ')]).size).toBe(0);
    expect(originalsForStravaCopies([watch, other, copy]).size).toBe(0);
  });

  it.each([null, '  ', 'Unknown source', 'UNKNOWN', 123])(
    'keeps Strava visible without an identified original (%j)',
    (fonte) => {
      const missing = recording(3, 'Watch', { fonte });
      expect(originalsForStravaCopies([missing, copy]).size).toBe(0);
    },
  );

  it('accepts a unique pair at the limits in either order, comparing instants', () => {
    const other = recording(2, ' STRAVA ', {
      inizio: `${appleWorkoutDate}T10:12:30+01:00`,
      fine: start('09:58:24'),
      durata_s: 2754,
      distanza_m: 7752,
    });
    for (const pair of [
      [watch, other],
      [other, watch],
    ])
      expect(originalsForStravaCopies(pair)).toEqual(new Map([[other.id, watch]]));
  });

  it.each([
    { inizio: start('09:12:31') },
    { durata_s: 2755 },
    { distanza_m: 7753 },
    { fine: start('09:58:01') },
    { durata_s: 0 },
    { durata_s: null },
    { distanza_m: 0 },
    { attivita: 'cycling' },
    { metadati: { HKIndoorWorkout: '1' } },
    { distanza_m: null, durata_s: 2697 },
  ])('leaves a conflicting or insufficient recording visible (%j)', (values) => {
    expect(originalsForStravaCopies([watch, recording(2, 'Strava', values)]).size).toBe(0);
  });

  it('does not use a generic sport group, a different day or an unrelated provider', () => {
    const unknown = { attivita: 'activity_444' };
    expect(
      originalsForStravaCopies([
        recording(1, 'Watchletic', unknown),
        recording(2, 'Strava', unknown),
      ]).size,
    ).toBe(0);
    expect(originalsForStravaCopies([watch, { ...copy, provider: 'garmin' }]).size).toBe(0);
    expect(originalsForStravaCopies([{ ...watch, provider: 'garmin' }, copy]).size).toBe(0);
    expect(originalsForStravaCopies([watch, { ...copy, localDate: '2026-11-18' }]).size).toBe(0);
  });

  it('needs nearly identical timing without a recorded distance', () => {
    const noDistance = recording(1, 'Watchletic', { distanza_m: null });
    expect(
      originalsForStravaCopies([
        noDistance,
        recording(2, 'Strava', { distanza_m: null, durata_s: 2698 }),
      ]).get(copy.id),
    ).toEqual(noDistance);
    expect(
      originalsForStravaCopies([noDistance, recording(2, 'Strava', { inizio: start('09:12:03') })])
        .size,
    ).toBe(0);
  });

  it('rejects ties from either source and keeps independent pairs', () => {
    const later = { inizio: start('11:12:00'), fine: start('11:57:00') };
    const laterWatch = recording(4, 'Watchletic', later);
    const laterCopy = recording(5, 'Strava', later);
    for (const source of ['Watchletic', 'Strava']) {
      const pairs = originalsForStravaCopies([
        watch,
        copy,
        recording(3, source),
        laterCopy,
        laterWatch,
      ]);
      expect(pairs).toEqual(new Map([[laterCopy.id, laterWatch]]));
    }
  });
});
