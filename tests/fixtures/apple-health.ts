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

// The farther run has the shorter timer. The summary overlaps two consecutive
// recordings, including one whose start is well outside the usual copy window.
export function overlappingAppleWorkouts() {
  const at = (seconds: number) =>
    new Date(Date.parse(`${appleWorkoutDate}T08:00:00Z`) + seconds * 1000).toISOString();
  const run = (id: number, start: number, end: number, distance: number) =>
    appleWorkout(id, {
      fonte: 'Strava',
      inizio: at(start),
      fine: at(end),
      durata_s: end - start,
      distanza_m: distance,
      statistiche: {},
    });
  return {
    shorter: run(41, 14400, 17400, 6200),
    farther: run(42, 14404, 17395, 7500),
    summary: run(43, 0, 7200, 20000),
    first: appleWorkout(44, {
      fonte: 'Another recorder',
      inizio: at(30),
      fine: at(6030),
      durata_s: 5900,
      distanza_m: 16990,
    }),
    last: run(45, 6060, 7410, 3000),
    indoor: { ...run(46, 32, 6032, 16989.95), metadati: { HKIndoorWorkout: '1' } },
    // The full workout also fits the ordinary copy limits of the first part.
    main: { ...run(61, 0, 3600, 10000), fonte: 'Another recorder' },
    tail: run(62, 3600, 3660, 200),
    complete: run(63, 0, 3660, 10200),
    adjacent: run(64, 3660, 3720, 200),
    independent: run(65, 0, 3600, 8140),
    shorterSpan: { ...run(66, 0, 2400, 8000), fonte: 'Another recorder' },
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

// Independent clocks. The optional HR gap is after the steady hour and
// deliberately does not coincide with either gap in the generated route.
export function outdoorHeart(cooldownGap: boolean) {
  const times = Array.from({ length: 1002 }, (_, i) => i * 5);
  if (cooldownGap) times.splice(times.indexOf(4705), 7, 4737);
  return times.map((elapsedSeconds) => ({ elapsedSeconds, bpm: 146 }));
}

export function appleOutdoorRun() {
  const start = Date.parse(appleWorkout(1).inizio);
  const at = (seconds: number) => new Date(start + seconds * 1000).toISOString();
  // Seven repeated timestamps, all outside [900, 4500]. Other than the
  // two long gaps the track advances by one or two seconds at a time.
  const percorso = Array.from({ length: 5007 }, (_, t) => t).flatMap((t) => {
    if ((t > 4133 && t < 4153) || (t > 4644 && t < 4681)) return [];
    if (t > 0 && t <= 4125 && t % 75 === 0) return [];
    const point = { lat: 0, lon: t / 40000, t: at(t) };
    return t >= 4800 && t < 4807 ? [point, point] : [point];
  });
  return appleWorkout(1, {
    fonte: 'Synthetic recorder',
    fine: at(5007),
    durata_s: 4904,
    distanza_m: 13690,
    percorso,
    statistiche: {
      HKQuantityTypeIdentifierHeartRate: { unita: 'count/min', media: 146.3 },
    },
  });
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

// Different exports of a paused session. Only the longer interval carries
// heart rate. The unpaused timer includes some, but not all, of the stop.
export function pausedStravaPair(active: number, elapsed: number, timer: number, extra: number) {
  const end = (span: number) =>
    new Date(Date.parse(`${appleWorkoutDate}T09:12:00Z`) + span * 1000).toISOString();
  return {
    detail: appleWorkout(51, {
      fonte: 'Strava',
      fine: end(elapsed),
      durata_s: active,
      distanza_m: 9000,
    }),
    simple: appleWorkout(52, {
      fonte: 'Strava',
      fine: end(timer),
      durata_s: timer,
      distanza_m: 9000 + extra,
      statistiche: {},
    }),
  };
}

export function sameIntervalPair() {
  const warmup = appleWorkout(53, {
    inizio: `${appleWorkoutDate}T08:56:30Z`,
    fine: `${appleWorkoutDate}T09:11:30Z`,
    durata_s: 900,
    distanza_m: 2200,
  });
  const watch = appleWorkout(54, { durata_s: 2630, distanza_m: 8000 });
  const farther = appleWorkout(55, { fonte: 'Strava', distanza_m: 8460, statistiche: {} });
  return { warmup, watch, farther };
}

// Synthetic Decathlon chest belt. The phone sends a generic label, rounded
// timestamps and distinct UUIDs. No production samples or identifiers.
export function appleBeltRun() {
  const workout = { ...appleOutdoorRun(), fonte: 'Watchletic' };
  const missing = new Set([0, 105, 400, 850, 1400, 3200, 4600, 4860]);
  const belt = [];
  let index = 0;
  for (let second = 0; second < 5007; second++) {
    if (missing.has(second)) continue;
    const slot = (index++ * 233) % 4999;
    const n = slot < 4090 ? 2 : slot < 4542 ? 1 : slot < 4992 ? 3 : 4;
    const split = slot < 1525 || (slot >= 4542 && slot < 4811);
    const bpm = second < 900 || second >= 4500 ? 155 : second < 2700 ? 140 : 146;
    for (let i = 0; i < n; i++)
      belt.push(
        appleHeartRate(
          10000 + belt.length,
          second,
          bpm + (split && i < 2 ? (i === 0 ? -1 : 1) : 0),
          { fonte: 'Appareil Bluetooth' },
        ),
      );
  }
  const watch = Array.from({ length: 7 }, (_, i) => appleHeartRate(30000 + i, 200 + i * 700, 103));
  return { workout, belt, watch };
}
