import { describe, expect, it } from 'vitest';
import {
  courseWaypointLimit,
  courseWaypointsSchema,
  racePointLimit,
} from '@athlete-panel/contracts';
import { parseTrack } from '../../plugins/race-analysis/parse';
import { analyzeTrack } from '../../plugins/race-analysis/geometry';
import { waypointsOnRoute } from '../../plugins/race-analysis/course-waypoints';
import { profileGpx, syntheticGpx } from '../fixtures/race-analysis';

const metersPerDegree = 111195;
const northLatitude = (km: number) => 45 + (km * 1000) / metersPerDegree;
const eastLongitude = (meters: number) =>
  6 + meters / (metersPerDegree * Math.cos((45 * Math.PI) / 180));
const waypoint = (name: string | null, km: number, eastMeters = 0) =>
  `<wpt lat="${northLatitude(km).toFixed(7)}" lon="${eastLongitude(eastMeters).toFixed(7)}">${name === null ? '' : `<name>${name}</name>`}</wpt>`;
const straightRoute = () =>
  profileGpx(
    [
      [0, 100],
      [20, 100],
    ],
    { noiseMeters: 0 },
  );
const withWaypoints = (gpx: string, ...waypoints: string[]) =>
  gpx.replace('<trk>', `${waypoints.join('')}<trk>`);
const read = (gpx: string) =>
  waypointsOnRoute(parseTrack({ name: 'course.gpx', bytes: Buffer.from(gpx) }, 'course'));
const near = (distanceMeters: number) => expect.closeTo(distanceMeters, -1);

describe('waypoints of a GPX course', () => {
  it('lists each named waypoint with its distance along the route, in route order', () => {
    expect(
      read(
        withWaypoints(
          straightRoute(),
          waypoint('Refuge', 12, 80),
          waypoint('Col', 5, -30),
          waypoint('Lake', 19.5),
        ),
      ),
    ).toEqual([
      { name: 'Col', distanceMeters: near(5000) },
      { name: 'Refuge', distanceMeters: near(12000) },
      { name: 'Lake', distanceMeters: near(19500) },
    ]);
  });
  it('reads a single waypoint and a namespaced waypoint', () => {
    expect(read(withWaypoints(straightRoute(), waypoint('Only', 3)))).toHaveLength(1);
    const namespaced = syntheticGpx({ namespace: true, waypointNames: ['Hut'] });
    expect(read(namespaced)).toMatchObject([{ name: 'Hut' }]);
  });
  it('offers none when the file has no waypoint', () => {
    expect(read(straightRoute())).toEqual([]);
  });
  it('drops a waypoint more than 200 m from the route and keeps one just inside', () => {
    expect(
      read(
        withWaypoints(
          straightRoute(),
          waypoint('Inside', 4, 190),
          waypoint('Outside', 8, 210),
          waypoint('Beyond the end, diagonal', 20.15, 150),
          waypoint('Far', 10, 5000),
          waypoint('Past the finish', 25),
        ),
      ),
    ).toEqual([{ name: 'Inside', distanceMeters: near(4000) }]);
  });
  it('drops unnamed waypoints, names that are not text and names over 80 characters', () => {
    const attributedName = `<wpt lat="${northLatitude(2)}" lon="6"><name lang="fr">Lang</name></wpt>`;
    const twoNames = `<wpt lat="${northLatitude(3)}" lon="6"><name>One</name><name>Two</name></wpt>`;
    expect(
      read(
        withWaypoints(
          straightRoute(),
          waypoint(null, 1),
          waypoint('', 1.5),
          waypoint('   ', 1.7),
          attributedName,
          twoNames,
          waypoint('x'.repeat(81), 4),
          waypoint('x'.repeat(80), 5),
        ),
      ),
    ).toEqual([{ name: 'x'.repeat(80), distanceMeters: near(5000) }]);
  });
  it('decodes the XML entities in a name and keeps markup as plain text', () => {
    expect(
      read(
        withWaypoints(
          straightRoute(),
          waypoint('Soup &amp; bread', 2),
          waypoint('&lt;b&gt;bold&lt;/b&gt;', 3),
          waypoint('Tab\n  and   spaces', 4),
        ),
      ).map(({ name }) => name),
    ).toEqual(['Soup & bread', '<b>bold</b>', 'Tab and spaces']);
  });
  it('skips a waypoint with a missing or invalid position without refusing the file', () => {
    const waypoints = [
      '<wpt lat="abc" lon="6"><name>Letters</name></wpt>',
      '<wpt lat="NaN" lon="6"><name>Not a number</name></wpt>',
      '<wpt lat="91" lon="6"><name>Too far north</name></wpt>',
      '<wpt lat="45.1" lon="181"><name>Too far east</name></wpt>',
      '<wpt lat="45.1"><name>No longitude</name></wpt>',
      '<wpt><name>No position</name></wpt>',
      waypoint('Valid', 6),
    ];
    expect(read(withWaypoints(straightRoute(), ...waypoints))).toEqual([
      { name: 'Valid', distanceMeters: near(6000) },
    ]);
  });
  it('does not place a waypoint with no latitude or no longitude on the equator or the meridian', () => {
    const equator =
      '<trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.02"/></trkseg></trk>';
    const meridian =
      '<trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0.02" lon="0"/></trkseg></trk>';
    expect(read(`<gpx><wpt lon="0.01"><name>No latitude</name></wpt>${equator}</gpx>`)).toEqual([]);
    expect(read(`<gpx><wpt lat="0.01"><name>No longitude</name></wpt>${meridian}</gpx>`)).toEqual(
      [],
    );
  });
  it('lists the same name twice, once per place along the route', () => {
    expect(read(withWaypoints(straightRoute(), waypoint('Aid', 15), waypoint('Aid', 5)))).toEqual([
      { name: 'Aid', distanceMeters: near(5000) },
      { name: 'Aid', distanceMeters: near(15000) },
    ]);
  });
  it('offers a waypoint beside an out-and-back route at each pass', () => {
    const outAndBack = `<gpx><trk><trkseg>${[0, 1, 2, 3, 4, 5, 4, 3, 2, 1, 0]
      .map((km) => `<trkpt lat="${northLatitude(km).toFixed(7)}" lon="6"/>`)
      .join('')}</trkseg></trk></gpx>`;
    expect(read(withWaypoints(outAndBack, waypoint('Aid', 2, 60), waypoint('Turn', 5)))).toEqual([
      { name: 'Aid', distanceMeters: near(2000) },
      { name: 'Turn', distanceMeters: near(5000) },
      { name: 'Aid', distanceMeters: near(8000) },
    ]);
  });
  it('offers both passes of a sparse out-and-back that has only a turnaround point', () => {
    const route = `<gpx><rte>${[0, 4, 0]
      .map((km) => `<rtept lat="${northLatitude(km).toFixed(7)}" lon="6"/>`)
      .join('')}</rte></gpx>`;
    expect(read(route.replace('<rte>', `${waypoint('Aid', 2, 50)}<rte>`))).toEqual([
      { name: 'Aid', distanceMeters: near(2000) },
      { name: 'Aid', distanceMeters: near(6000) },
    ]);
  });
  it('finds a waypoint on the other side of longitude 180', () => {
    const route =
      '<gpx><trk><trkseg><trkpt lat="45" lon="179.99"/><trkpt lat="45" lon="-179.99"/></trkseg></trk></gpx>';
    const crossing = '<wpt lat="45" lon="180"><name>Date line</name></wpt>';
    const eastOfIt = '<wpt lat="45" lon="-179.995"><name>East of it</name></wpt>';
    expect(read(withWaypoints(route, crossing, eastOfIt))).toEqual([
      { name: 'Date line', distanceMeters: near(787) },
      { name: 'East of it', distanceMeters: near(1180) },
    ]);
  });
  it('does not match a waypoint on the opposite meridian or one with an out of range position', () => {
    const route =
      '<trk><trkseg><trkpt lat="45" lon="-0.01"/><trkpt lat="45" lon="0.01"/></trkseg></trk>';
    const waypoints = [
      '<wpt lat="45" lon="180"><name>Opposite meridian</name></wpt>',
      '<wpt lat="45" lon="360"><name>Full turn</name></wpt>',
      '<wpt lat="135" lon="0"><name>Past the pole</name></wpt>',
      '<wpt lat="45" lon="0"><name>On the route</name></wpt>',
    ];
    expect(read(`<gpx>${waypoints.join('')}${route}</gpx>`)).toEqual([
      { name: 'On the route', distanceMeters: near(786) },
    ]);
  });
  it('finds a waypoint at the end of an edge that runs over most of the longitudes, in both directions', () => {
    const waypoints = '<wpt lat="89.99" lon="0"><name>Pole</name></wpt>';
    const forward = `<gpx>${waypoints}<trk><trkseg><trkpt lat="89.99" lon="179.999"/><trkpt lat="89.99" lon="-0.002"/></trkseg></trk></gpx>`;
    const backward = `<gpx>${waypoints}<trk><trkseg><trkpt lat="89.99" lon="-0.002"/><trkpt lat="89.99" lon="179.999"/></trkseg></trk></gpx>`;
    expect(read(forward)).toMatchObject([
      { name: 'Pole', distanceMeters: expect.closeTo(2224, -2) },
    ]);
    expect(read(backward)).toMatchObject([{ name: 'Pole', distanceMeters: 0 }]);
  });
  it.each([
    [89.999, 111],
    [89.997, 334],
  ])(
    'finds a waypoint at the pole on an edge from latitude %s that spans exactly 180 degrees, in both directions',
    (latitude, halfwayMeters) => {
      const waypoints = [-90, 0, 90, 180]
        .map((longitude) => `<wpt lat="90" lon="${longitude}"><name>Pole ${longitude}</name></wpt>`)
        .join('');
      const edge = (from: number, to: number) =>
        `<gpx>${waypoints}<trk><trkseg><trkpt lat="${latitude}" lon="${from}"/><trkpt lat="${latitude}" lon="${to}"/></trkseg></trk></gpx>`;
      const atTheMiddle = [-90, 0, 180, 90].map((longitude) => ({
        name: `Pole ${longitude}`,
        distanceMeters: expect.closeTo(halfwayMeters, -1),
      }));
      expect(read(edge(0, 180))).toMatchObject(atTheMiddle);
      expect(read(edge(180, 0))).toMatchObject(atTheMiddle);
    },
  );
  it('places a waypoint at a point the track records twice in a row', () => {
    const route =
      '<gpx><wpt lat="45" lon="6"><name>Start</name></wpt><trk><trkseg><trkpt lat="45" lon="6"/><trkpt lat="45" lon="6"/><trkpt lat="45.009" lon="6"/></trkseg></trk></gpx>';
    expect(read(route)).toEqual([{ name: 'Start', distanceMeters: 0 }]);
  });
  it('keeps reading valid waypoints after many with an impossible latitude', () => {
    const impossible = Array.from(
      { length: courseWaypointLimit },
      (_, i) => `<wpt lat="135" lon="0"><name>Nowhere ${i}</name></wpt>`,
    ).join('');
    const gpx = withWaypoints(straightRoute(), impossible, waypoint('Real', 5));
    expect(
      parseTrack({ name: 'course.gpx', bytes: Buffer.from(gpx) }, 'course').waypoints,
    ).toMatchObject([{ name: 'Real' }]);
  });
  it('does not join two track segments and counts distance the way the analysis does', () => {
    const gpx = profileGpx(
      [
        [0, 100],
        [20, 100],
      ],
      { noiseMeters: 0, gapAtKm: 10 },
    );
    const parsed = parseTrack(
      { name: 'course.gpx', bytes: Buffer.from(withWaypoints(gpx, waypoint('Finish', 20))) },
      'course',
    );
    expect(waypointsOnRoute(parsed)).toEqual([
      { name: 'Finish', distanceMeters: Math.round(analyzeTrack(parsed).distanceMeters) },
    ]);
    const twoSegments = `<gpx><trk><trkseg><trkpt lat="45" lon="6"/><trkpt lat="45.01" lon="6"/></trkseg><trkseg><trkpt lat="45.03" lon="6"/><trkpt lat="45.04" lon="6"/></trkseg></trk></gpx>`;
    const betweenSegments = `<wpt lat="45.02" lon="6"><name>Gap</name></wpt>`;
    expect(read(twoSegments.replace('<trk>', `${betweenSegments}<trk>`))).toEqual([]);
  });
  it('keeps a waypoint offered on a route recorded as route points', () => {
    const route = `<gpx><wpt lat="45.005" lon="6"><name>Hut</name></wpt><rte><rtept lat="45" lon="6"/><rtept lat="45.01" lon="6"/></rte></gpx>`;
    expect(read(route)).toEqual([{ name: 'Hut', distanceMeters: near(556) }]);
  });
  it('reads nothing from a FIT file', () => {
    expect(
      waypointsOnRoute({ points: [], waypoints: [], elapsedSeconds: null, format: 'fit' }),
    ).toEqual([]);
  });
  it('stops at the limit for a file with thousands of waypoints', () => {
    const many = Array.from({ length: 60000 }, (_, i) =>
      waypoint(`Cue ${i}`, (i % 2000) / 100),
    ).join('');
    const gpx = withWaypoints(straightRoute(), many);
    expect(gpx.length).toBeLessThan(10 * 1024 * 1024);
    expect(
      parseTrack({ name: 'course.gpx', bytes: Buffer.from(gpx) }, 'course').waypoints,
    ).toHaveLength(courseWaypointLimit);
    const waypoints = read(gpx);
    expect(waypoints).toHaveLength(courseWaypointLimit);
    expect(() => courseWaypointsSchema.parse({ waypoints })).not.toThrow();
  });
  it('skips the spherical projection for edges far from a waypoint on a course along the equator', () => {
    const pointCount = racePointLimit;
    const points = Array.from({ length: pointCount }, (_, i) => ({
      latitude: 0,
      longitude: i * 0.003,
      elevation: null,
      time: null,
      segment: 0,
    }));
    const waypoints = Array.from({ length: 100 }, (_, i) => ({
      name: `Cue ${i}`,
      latitude: 0,
      longitude: i * 3,
    }));
    const originalAtan2 = Math.atan2;
    let projections = 0;
    Math.atan2 = (y, x) => {
      projections += 1;
      if (projections > pointCount * 3) throw new Error('Too many spherical projections');
      return originalAtan2(y, x);
    };
    try {
      const listed = waypointsOnRoute({ points, waypoints, elapsedSeconds: null, format: 'gpx' });
      expect(listed).toHaveLength(waypoints.length);
    } finally {
      Math.atan2 = originalAtan2;
    }
  });
  it('still refuses malformed XML inside a waypoint', () => {
    expect(() =>
      read(withWaypoints(straightRoute(), '<wpt lat="45.1" lon="6"><name>Open</wpt>')),
    ).toThrow(/not valid GPX/);
  });
});
