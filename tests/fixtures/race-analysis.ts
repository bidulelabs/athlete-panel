import type { TrackAnalysis, TrainingEvent } from '@athlete-panel/contracts';
import type { CourseTrack } from '../../plugins/race-analysis/estimate';

export const courseRaceId = '11300000-0000-4000-8000-000000000001';
export function courseRace(): TrainingEvent {
  return {
    id: courseRaceId,
    revision: 1,
    kind: 'race',
    title: 'Alpine Trail 42',
    date: '2027-08-29',
    notes: 'Synthetic trail race for course-analysis verification.',
  };
}
export const courseTrackOf = (analysis: TrackAnalysis): CourseTrack => ({
  ...analysis,
  sections: analysis.sections.map((section, index) => ({
    ...section,
    id: `11300000-0000-4000-8000-${String(index + 100).padStart(12, '0')}`,
  })),
});
export function syntheticGpx(
  options: {
    km?: number;
    latitude?: number;
    ascent?: number;
    seconds?: number;
    count?: number;
    elevation?: 'full' | 'partial' | 'none';
    namespace?: boolean;
    salt?: string;
    pauseSeconds?: number;
    waypointNames?: string[];
  } = {},
) {
  const {
    km = 42,
    latitude = 45,
    ascent = 2324,
    seconds,
    count = 841,
    elevation = 'full',
    namespace = false,
    salt = '',
    pauseSeconds = 0,
    waypointNames = [],
  } = options;
  const radius = (km * 1000) / (2 * Math.PI * 111195);
  const prefix = namespace ? 'g:' : '';
  const pauseAfter = Math.floor(count / 2);
  const pointAt = (i: number, pausedSeconds: number) => {
    const t = i / (count - 1),
      angle = 2 * Math.PI * t;
    const lat = latitude + radius * Math.cos(angle),
      lon = 6 + (radius * Math.sin(angle)) / Math.cos((latitude * Math.PI) / 180);
    const ele = 900 + (ascent / 4) * (1 - Math.cos(4 * Math.PI * t));
    const height =
      elevation === 'none' || (elevation === 'partial' && i === Math.floor(count / 2))
        ? ''
        : `<${prefix}ele>${ele.toFixed(2)}</${prefix}ele>`;
    const time = seconds
      ? `<${prefix}time>${new Date(Date.UTC(2027, 5, 1, 7) + (seconds * t + pausedSeconds) * 1000).toISOString()}</${prefix}time>`
      : '';
    return `<${prefix}trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}">${height}${time}</${prefix}trkpt>`;
  };
  const waypoints = waypointNames
    .map((name, i) => {
      const angle = (2 * Math.PI * (i + 1)) / (waypointNames.length + 1);
      const lat = latitude + radius * Math.cos(angle),
        lon = 6 + (radius * Math.sin(angle)) / Math.cos((latitude * Math.PI) / 180);
      return `<${prefix}wpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"><${prefix}name>${name}</${prefix}name></${prefix}wpt>`;
    })
    .join('');
  const points = Array.from({ length: count }, (_, i) =>
    i === pauseAfter && pauseSeconds
      ? pointAt(i, 0) + pointAt(i, pauseSeconds)
      : pointAt(i, i > pauseAfter ? pauseSeconds : 0),
  ).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><${prefix}gpx version="1.1" creator="synthetic" ${namespace ? 'xmlns:g' : 'xmlns'}="http://www.topografix.com/GPX/1/1"><${prefix}metadata><${prefix}name>Synthetic ${salt}</${prefix}name></${prefix}metadata>${waypoints}<${prefix}trk><${prefix}trkseg>${points}</${prefix}trkseg></${prefix}trk></${prefix}gpx>`;
}
export const courseReferences = [
  { title: 'Crêtes du Lac', km: 36, ascent: 1850, seconds: 5 * 3600 + 12 * 60 },
  { title: 'Boucle des Sapins', km: 28, ascent: 1320, seconds: 3 * 3600 + 46 * 60 },
  { title: 'Trail des Roches', km: 44, ascent: 2410, seconds: 6 * 3600 + 58 * 60 },
  { title: 'Traversée du Plateau', km: 32, ascent: 1420, seconds: 4 * 3600 + 24 * 60 },
];
export type ProfileBump = {
  fromKm: number;
  toKm: number;
  amplitudeMeters: number;
  periodKm: number;
};
export function profileGpx(
  profile: ReadonlyArray<readonly [kilometer: number, elevationMeters: number]>,
  {
    bumps = [],
    noiseMeters = 1.5,
    gapAtKm = null,
    speedKmh = null,
    startLatitude = 45,
    startLongitude = 6,
  }: {
    bumps?: ProfileBump[];
    noiseMeters?: number;
    gapAtKm?: number | null;
    /** With a speed, each point carries a `<time>`, as a recorded ride does. */
    speedKmh?: number | null;
    /** Where the course starts, for a test that needs the same shape somewhere else. */
    startLatitude?: number;
    startLongitude?: number;
  } = {},
) {
  const totalMeters = profile.at(-1)![0] * 1000;
  const count = Math.round(totalMeters / 20) + 1;
  const points = Array.from({ length: count }, (_, i) => {
    const kilometer = (i * 20) / 1000;
    const next = Math.max(
      1,
      profile.findIndex(([profileKilometer]) => profileKilometer >= kilometer),
    );
    const [fromKm, fromMeters] = profile[next - 1]!,
      [toKm, toMeters] = profile[next]!;
    const bumpMeters = bumps
      .filter((bump) => kilometer >= bump.fromKm && kilometer <= bump.toKm)
      .reduce(
        (sum, bump) =>
          sum +
          bump.amplitudeMeters *
            Math.sin((2 * Math.PI * (kilometer - bump.fromKm)) / bump.periodKm),
        0,
      );
    const jitter = (((Math.sin(i * 12.9898) * 43758.5453) % 1) + 1) % 1;
    const ele =
      fromMeters +
      ((toMeters - fromMeters) * (kilometer - fromKm)) / (toKm - fromKm) +
      bumpMeters +
      (jitter - 0.5) * 2 * noiseMeters;
    const startsSecondSegment =
      gapAtKm !== null && kilometer >= gapAtKm && kilometer - 0.02 < gapAtKm;
    const time =
      speedKmh === null
        ? ''
        : `<time>${new Date(
            Date.parse('2026-06-01T06:00:00Z') + (i * 20 * 3600) / speedKmh,
          ).toISOString()}</time>`;
    return `${startsSecondSegment ? '</trkseg><trkseg>' : ''}<trkpt lat="${(startLatitude + (i * 20) / 111195).toFixed(7)}" lon="${startLongitude.toFixed(7)}"><ele>${ele.toFixed(2)}</ele>${time}</trkpt>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="synthetic" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${points}</trkseg></trk></gpx>`;
}
export const flatClimbDescentProfile = [
  [0, 1000],
  [3, 1000],
  [8, 1550],
  [8.4, 1550],
  [13, 2100],
  [14, 2000],
  [21, 1200],
  [25, 1230],
] as const;

// A rolling trail with a very slow climb and one drifting fix at a stop.
export function trailPaceGpx(date: string) {
  let meters = 0;
  const points = Array.from({ length: 61 }, (_, i) => {
    if (i) meters += i === 30 ? 0.12 : i >= 42 && i <= 45 ? 15 : 88 + 19 * Math.sin(i / 2);
    const lat = 45 + meters / 111195;
    const lon = 6 + 0.003 * Math.sin(meters / 400);
    const altitude = 800 + 40 * Math.sin(meters / 600);
    const time = new Date(Date.parse(date + 'T09:00:00Z') + i * 30000);
    return `<trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"><ele>${altitude.toFixed(1)}</ele><time>${time.toISOString()}</time></trkpt>`;
  });
  return `<gpx version="1.1" creator="synthetic" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${points.join('')}</trkseg></trk></gpx>`;
}
