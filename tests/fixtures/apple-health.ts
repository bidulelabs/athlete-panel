export const appleWorkoutDate = '2026-11-17';
export const appleUuid = (value: number) =>
  `00000000-0000-4000-8000-${value.toString().padStart(12, '0')}`;

export const appleConnectionTest = { app: 'salute-libera', versione: 1, prova: true };

export function appleBatch(overrides: Record<string, unknown>) {
  return {
    app: 'salute-libera',
    versione: 1,
    dispositivo: 'iPhone17,1',
    inviato: '2026-11-27T10:04:00+01:00',
    ...overrides,
  };
}

export const appleRoutePoints = Array.from({ length: 6 }, (_, index) => ({
  lat: 45.46 + index * 0.00045,
  lon: 9.19,
  alt: 122 + index * 4,
  t: `${appleWorkoutDate}T09:12:0${index}Z`,
}));

export function appleWorkout(id: number, overrides: Record<string, unknown> = {}) {
  return {
    uuid: appleUuid(id),
    attivita: 'running',
    inizio: `${appleWorkoutDate}T09:12:00Z`,
    fine: `${appleWorkoutDate}T09:57:00Z`,
    durata_s: 2700,
    distanza_m: 7600,
    fonte: 'Synthetic Apple Watch',
    statistiche: {
      HKQuantityTypeIdentifierHeartRate: { unita: 'count/min', media: 148, massimo: 171 },
    },
    metadati: { HKIndoorWorkout: '0', HKTimeZone: 'Europe/Paris', HKElevationAscended: '140 m' },
    ...overrides,
  };
}

export function appleHeartRate(
  id: number,
  secondsFromStart: number,
  bpm: number,
  overrides: Record<string, unknown> = {},
) {
  const timestamp = new Date(
    Date.parse(`${appleWorkoutDate}T09:12:00Z`) + secondsFromStart * 1000,
  ).toISOString();
  return {
    uuid: appleUuid(id),
    tipo: 'HKQuantityTypeIdentifierHeartRate',
    unita: 'count/min',
    valore: bpm,
    inizio: timestamp,
    fine: timestamp,
    fonte: 'Synthetic Apple Watch',
    ...overrides,
  };
}

// 2 km warm-up, then 10 km/h at a fixed grade for one hour. Stop the watch
// one second after the last reading so the 4500 s marker is inside [start, end).
export function appleTreadmill(heartSource = 'Watchletic') {
  const workout = appleWorkout(1, {
    fonte: 'Watchletic',
    inizio: `${appleWorkoutDate}T10:12:00+01:00`,
    fine: `${appleWorkoutDate}T11:27:01+01:00`,
    durata_s: 4501,
    distanza_m: 12000,
    metadati: { HKIndoorWorkout: '1', HKTimeZone: 'Europe/Paris' },
    statistiche: {
      HKQuantityTypeIdentifierHeartRate: { unita: 'count/min', media: 140, massimo: 146 },
    },
  });
  const campioni = Array.from({ length: 451 }, (_, i) =>
    appleHeartRate(100 + i, 10 * i, i < 90 ? 128 : i < 270 ? 140 : 146, { fonte: heartSource }),
  );
  return { workout, campioni, window: { from: 900, to: 4500 } };
}
