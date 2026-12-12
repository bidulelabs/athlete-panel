import type {
  CommandInput,
  CourseEstimate,
  CourseSection,
  RacePlan,
} from '../../packages/contracts/src';
import { DEMO_NUTRITION_PRODUCT_IDS } from './demo-plan';

export const DEMO_RACE_TITLE = 'Ridge Trail 28 km';
export const DEMO_SECONDARY_RACE_TITLE = 'Valley Sky Half 21 km';
export const DEMO_COURSE_FILENAME = 'ridge-trail-28k.gpx';

export const DEMO_STATION_IDS = {
  refuge: '10000000-0000-4000-8000-000000000201',
  alpage: '10000000-0000-4000-8000-000000000202',
  croix: '10000000-0000-4000-8000-000000000203',
} as const;

type Waypoint = readonly [eastKm: number, northKm: number, elevationMeters: number];

const RIDGE_TRAIL_WAYPOINTS: readonly Waypoint[] = [
  [0.0, 0.0, 680],
  [1.1, 0.4, 700],
  [2.3, 0.9, 735],
  [3.1, 1.8, 860],
  [3.8, 1.5, 995],
  [4.6, 2.6, 1135],
  [5.8, 3.2, 1255],
  [6.9, 3.8, 1185],
  [8.0, 3.4, 1275],
  [9.2, 2.7, 1335],
  [9.9, 1.5, 1170],
  [9.4, 0.2, 1020],
  [8.4, -0.7, 915],
  [7.6, -1.7, 1070],
  [6.5, -2.5, 1255],
  [5.3, -2.9, 1450],
  [4.2, -2.3, 1605],
  [3.1, -2.8, 1490],
  [2.2, -2.1, 1555],
  [1.3, -2.7, 1340],
  [0.6, -1.9, 1085],
  [-0.3, -1.6, 865],
  [-0.8, -0.8, 735],
  [-0.4, -0.2, 700],
  [0.0, 0.0, 680],
];

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function sampleTrackPoints(
  waypoints: readonly Waypoint[],
  substepsPerSegment: number,
  originLat: number,
  originLon: number,
  jitterMeters: number,
) {
  const kmPerDegLat = 111.195;
  const kmPerDegLon = kmPerDegLat * Math.cos((originLat * Math.PI) / 180);
  const points: { lat: number; lon: number; ele: number }[] = [];
  const lastIndex = waypoints.length - 1;
  for (let seg = 0; seg < lastIndex; seg++) {
    const p0 = waypoints[Math.max(0, seg - 1)]!;
    const p1 = waypoints[seg]!;
    const p2 = waypoints[seg + 1]!;
    const p3 = waypoints[Math.min(lastIndex, seg + 2)]!;
    const steps = seg === lastIndex - 1 ? substepsPerSegment + 1 : substepsPerSegment;
    for (let s = 0; s < steps; s++) {
      const t = s / substepsPerSegment;
      const eastKm = catmullRom(p0[0], p1[0], p2[0], p3[0], t);
      const northKm = catmullRom(p0[1], p1[1], p2[1], p3[1], t);
      const baseEle = catmullRom(p0[2], p1[2], p2[2], p3[2], t);
      const idx = points.length;
      const ripple =
        jitterMeters > 0 && idx > 0 && !(seg === lastIndex - 1 && s === steps - 1)
          ? Math.sin(idx * 1.7) * jitterMeters
          : 0;
      points.push({
        lat: originLat + northKm / kmPerDegLat,
        lon: originLon + eastKm / kmPerDegLon,
        ele: Math.max(0, baseEle + ripple),
      });
    }
  }
  return points;
}

function serializeGpx({
  name,
  points,
  startIso,
  durationSeconds,
}: {
  name: string;
  points: readonly { lat: number; lon: number; ele: number }[];
  startIso?: string;
  durationSeconds?: number;
}): string {
  const startMs = startIso ? Date.parse(startIso) : null;
  const totalSegments = Math.max(1, points.length - 1);
  const trkpts = points
    .map((pt, index) => {
      const timeTag =
        startMs !== null && durationSeconds
          ? `<time>${new Date(startMs + Math.round((durationSeconds * index * 1000) / totalSegments)).toISOString()}</time>`
          : '';
      return `<trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lon.toFixed(6)}"><ele>${pt.ele.toFixed(1)}</ele>${timeTag}</trkpt>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="athlete-panel-synthetic" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${name}</name></metadata><trk><name>${name}</name><trkseg>${trkpts}</trkseg></trk></gpx>`;
}

export function buildDemoCourseGpx(): string {
  const points = sampleTrackPoints(RIDGE_TRAIL_WAYPOINTS, 10, 45.74, 6.21, 2.5);
  return serializeGpx({ name: DEMO_RACE_TITLE, points });
}

export type DemoReferenceEffortSpec = {
  title: string;
  filename: string;
  terrain: 1 | 2 | 3 | 4 | 5;
  gpx: string;
};

const REFERENCE_SHAPES: readonly {
  title: string;
  filename: string;
  terrain: 1 | 2 | 3 | 4 | 5;
  originLat: number;
  originLon: number;
  durationSeconds: number;
  startIso: string;
  waypoints: readonly Waypoint[];
}[] = [
  {
    title: 'River Valley Tempo 16 km',
    filename: 'river-valley-tempo-16k.gpx',
    terrain: 2,
    originLat: 45.82,
    originLon: 6.14,
    durationSeconds: 6300,
    startIso: '2026-06-14T07:00:00Z',
    waypoints: [
      [0.0, 0.0, 520],
      [2.0, 0.5, 545],
      [4.0, 1.2, 610],
      [6.1, 0.9, 575],
      [7.4, -0.3, 655],
      [5.8, -1.1, 600],
      [3.6, -0.8, 565],
      [1.6, -0.4, 535],
      [0.0, 0.0, 520],
    ],
  },
  {
    title: 'Forest Loop 22 km',
    filename: 'forest-loop-22k.gpx',
    terrain: 3,
    originLat: 45.69,
    originLon: 6.19,
    durationSeconds: 9660,
    startIso: '2026-07-05T07:00:00Z',
    waypoints: [
      [0.0, 0.0, 640],
      [2.2, 0.9, 720],
      [4.1, 2.4, 995],
      [6.1, 1.8, 890],
      [8.1, 2.8, 1180],
      [9.0, 0.4, 960],
      [7.0, -1.2, 1085],
      [4.5, -1.8, 830],
      [2.0, -1.0, 690],
      [0.0, 0.0, 640],
    ],
  },
  {
    title: 'Alpine Ridge 26 km',
    filename: 'alpine-ridge-26k.gpx',
    terrain: 4,
    originLat: 45.78,
    originLon: 6.29,
    durationSeconds: 12420,
    startIso: '2026-08-02T07:00:00Z',
    waypoints: [
      [0.0, 0.0, 760],
      [2.3, 0.9, 890],
      [4.3, 2.6, 1290],
      [6.7, 3.6, 1460],
      [8.8, 1.9, 1140],
      [10.6, 0.1, 1520],
      [9.1, -2.1, 1340],
      [6.3, -3.1, 1680],
      [3.7, -2.3, 1240],
      [1.5, -1.1, 890],
      [0.0, 0.0, 760],
    ],
  },
  {
    title: 'High Valley Trail 33 km',
    filename: 'high-valley-trail-33k.gpx',
    terrain: 3,
    originLat: 45.65,
    originLon: 6.27,
    durationSeconds: 14940,
    startIso: '2026-08-23T06:30:00Z',
    waypoints: [
      [0.0, 0.0, 710],
      [2.9, 1.1, 830],
      [5.9, 2.8, 1220],
      [9.1, 3.7, 1480],
      [12.2, 2.4, 1120],
      [13.9, -0.2, 1390],
      [12.4, -2.9, 1650],
      [9.1, -3.7, 1280],
      [5.9, -2.6, 1440],
      [2.8, -1.8, 970],
      [0.0, 0.0, 710],
    ],
  },
];

export function buildDemoReferenceEfforts(): DemoReferenceEffortSpec[] {
  return REFERENCE_SHAPES.map((shape) => {
    const points = sampleTrackPoints(shape.waypoints, 8, shape.originLat, shape.originLon, 1.5);
    return {
      title: shape.title,
      filename: shape.filename,
      terrain: shape.terrain,
      gpx: serializeGpx({
        name: shape.title,
        points,
        startIso: shape.startIso,
        durationSeconds: shape.durationSeconds,
      }),
    };
  });
}

function pacingGuidanceForSection(
  section: CourseSection,
  index: number,
  totalSections: number,
): { name: string; effort: string } {
  const length = Math.max(1, section.toMeters - section.fromMeters);
  const ascent = section.ascentMeters ?? 0;
  const descent = section.descentMeters ?? 0;
  const netSlope = (100 * (ascent - descent)) / length;
  if (index === 0)
    return {
      name: 'Valley warm-up',
      effort: 'Easy aerobic rhythm; stay strictly conversational and avoid early surges.',
    };
  if (index === totalSections - 1)
    return {
      name: 'Valley finish',
      effort: 'Open stride on runnable ground; finish strong with remaining reserves.',
    };
  if (netSlope > 5)
    return {
      name: ascent > 500 ? 'Main headwall climb' : 'Forest switchback climb',
      effort: 'Power hike pitches steeper than 12%; keep breathing rhythmic and take a gel early.',
    };
  if (netSlope < -5)
    return {
      name: descent > 500 ? 'Long ridge descent' : 'Pasture descent',
      effort: 'Quick light steps; protect quads on loose rock and sip fluids before the bottom.',
    };
  return {
    name: 'Rolling ridge traverse',
    effort: 'Smooth turnover across rollers; settle heart rate and prepare for the next climb.',
  };
}

type RacePlanCreateCommand = Extract<CommandInput, { action: 'racePlan.create' }>;
type RaceScenarioCreateCommand = Extract<CommandInput, { action: 'raceScenario.create' }>;
type RehearsalCreateCommand = Extract<CommandInput, { action: 'rehearsal.create' }>;

export function buildDemoRaceStations(totalMeters: number): RacePlan['stations'] {
  const round100 = (meters: number) => Math.max(500, Math.round(meters / 100) * 100);
  return [
    {
      id: DEMO_STATION_IDS.refuge,
      name: 'Refuge des Sapins',
      distanceMeters: round100(totalMeters * 0.32),
      cutoff: { dayOffset: 0, time: '10:30' },
      stopSeconds: 90,
      water: true,
      food: 'Oranges, salted crackers, warm broth',
      dropBag: [],
      action: 'Top off both 500 ml flasks and grab salted crackers before the descent.',
      source: 'Race guide',
      verified: true,
    },
    {
      id: DEMO_STATION_IDS.alpage,
      name: 'Alpage du Torrent',
      distanceMeters: round100(totalMeters * 0.54),
      cutoff: { dayOffset: 0, time: '12:00' },
      stopSeconds: 180,
      water: true,
      food: 'Bananas, alpine cheese, broth, electrolyte mix',
      dropBag: [
        { productId: DEMO_NUTRITION_PRODUCT_IDS.gel, servings: 2 },
        { productId: DEMO_NUTRITION_PRODUCT_IDS.drink, servings: 1 },
      ],
      action: 'Mix fresh Electrolyte Carb flask, restock 2 gels from drop bag, unclip poles.',
      source: 'Race guide',
      verified: true,
    },
    {
      id: DEMO_STATION_IDS.croix,
      name: 'Croix de la Crête',
      distanceMeters: round100(totalMeters * 0.78),
      cutoff: { dayOffset: 0, time: '14:00' },
      stopSeconds: 60,
      water: true,
      food: 'Water and isotonic drink',
      dropBag: [],
      action: 'Quick 300 ml water top-up and check windbreaker before the long descent.',
      source: 'Race guide',
      verified: true,
    },
  ];
}

function buildDemoRaceNutrition(): RacePlan['nutrition'] {
  return {
    targets: {
      carbohydrateGramsPerHour: 70,
      fluidMillilitresPerHour: 550,
      sodiumMilligramsPerHour: 550,
    },
    schedule: [
      { productId: DEMO_NUTRITION_PRODUCT_IDS.gel, servings: 1, everyMinutes: 45 },
      { productId: DEMO_NUTRITION_PRODUCT_IDS.drink, servings: 1, everyMinutes: 60 },
    ],
    cues: [
      {
        when: '15 min before each main climb',
        text: 'Take one citrus gel while the grade is still runnable so digestion stays calm.',
      },
      {
        when: 'Leaving every aid station',
        text: 'Drink 150 ml right out of the station before locking back into rhythm.',
      },
    ],
    daysBefore:
      'Increase complex carbohydrates (oats, rice, pasta) 36 hours out; keep evening fiber light and sip 500 ml electrolytes the night before.',
    breakfast:
      '05:45 — Oatmeal with banana, honey, pinch of salt, and one coffee (2h 15m before start).',
    recovery:
      'Within 30 minutes: 500 ml electrolyte drink plus fruit yogurt bowl; warm balanced meal within 2 hours.',
  };
}

export function buildDemoRacePlanCommand({
  eventId,
  courseId,
  sections,
  totalMeters,
}: {
  eventId: string;
  courseId: string;
  sections: readonly CourseSection[];
  totalMeters: number;
}): RacePlanCreateCommand {
  return {
    action: 'racePlan.create',
    values: {
      eventId,
      courseId,
      target: 'Finish strong under 3h 55m with steady climbing',
      briefing:
        'Start patiently along the valley, settle into a sustainable power-hike rhythm up Col des Sapins, fuel every 45 minutes from the start, and keep quads fresh for the long descent off Pointe de la Crête.',
      pacing: sections.map((section, index) => ({
        fromMeters: section.fromMeters,
        toMeters: section.toMeters,
        ...pacingGuidanceForSection(section, index, sections.length),
      })),
      assumptions: [
        'Dry trail surface with firm footing along the upper ridge',
        'Cool 11°C morning start warming to 18°C in the valley by midday',
        'Poles allowed after the first 3 km valley warm-up',
      ],
      openQuestions: [
        'Confirm mandatory windproof jacket weight check at bib pickup',
        'Check whether warm broth is ready at Alpage du Torrent before 10:30',
      ],
      startTime: '08:00',
      finishCutoff: { dayOffset: 0, time: '15:30' },
      stations: buildDemoRaceStations(totalMeters),
      nutrition: buildDemoRaceNutrition(),
      effortPercent: 0,
      weatherPercent: 0,
      weatherNote: '',
    },
  };
}

export function buildDemoRaceScenarios({
  eventId,
  courseId,
  stations,
  estimate,
}: {
  eventId: string;
  courseId: string;
  stations: RacePlan['stations'];
  estimate: CourseEstimate;
}): RaceScenarioCreateCommand[] {
  const basedOn = {
    courseId,
    stations: stations.map(({ id, distanceMeters, stopSeconds, cutoff }) => ({
      id,
      distanceMeters,
      stopSeconds,
      cutoff,
    })),
    courseEstimate: {
      seconds: estimate.seconds,
      lowSeconds: estimate.lowSeconds,
      highSeconds: estimate.highSeconds,
    },
    effortPercent: 0,
    weatherPercent: 0,
  };
  return [
    {
      action: 'raceScenario.create',
      values: {
        eventId,
        name: 'Conservative start',
        effortPercent: 4,
        weatherPercent: 0,
        weatherNote: '',
        stops: [],
        basedOn,
      },
    },
    {
      action: 'raceScenario.create',
      values: {
        eventId,
        name: 'Warm afternoon',
        effortPercent: 0,
        weatherPercent: 6.5,
        weatherNote: '26°C forecast on exposed ridge; allow an extra 2 min cooling stop at Alpage.',
        stops: [{ stationId: DEMO_STATION_IDS.alpage, stopSeconds: 300 }],
        basedOn,
      },
    },
  ];
}

export function buildDemoRehearsalCommand({
  eventId,
  workoutId,
}: {
  eventId: string;
  workoutId: string;
}): RehearsalCreateCommand {
  return {
    action: 'rehearsal.create',
    values: {
      eventId,
      workoutId,
      items: [
        {
          productName: 'Isotonic Citrus Gel',
          carbohydrateGrams: 30,
          fluidMillilitres: 0,
          plannedServings: 2,
          takenServings: 2,
        },
        {
          productName: 'Electrolyte Carb Mix (500 ml)',
          carbohydrateGrams: 35,
          fluidMillilitres: 500,
          plannedServings: 2,
          takenServings: 2,
        },
      ],
      extraFluidMillilitres: 350,
      stomach: 'comfortable',
      conditions: '16°C, dry ridge trail, light breeze',
      lesson:
        'Taking each gel 15 minutes before the steep switchbacks kept energy steady and stomach completely calm over 2h 08m.',
    },
  };
}
