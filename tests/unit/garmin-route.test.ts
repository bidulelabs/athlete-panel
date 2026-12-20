import { describe, expect, it } from 'vitest';
import { garminRouteGpx } from '../../plugins/garmin/route';
import { parseTrack } from '../../plugins/race-analysis/parse';

const point = (index: number, extra = {}) => ({
  lat: 45.1 + index * 0.001,
  lon: 6.2 + index * 0.001,
  altitude: 1000 + index * 5,
  time: Date.UTC(2026, 9, 24, 8, 0, index * 30),
  distanceInMeters: index * 120,
  ...extra,
});
const polyline = (count: number, extra = {}) => ({
  geoPolylineDTO: { polyline: Array.from({ length: count }, (_, index) => point(index, extra)) },
});

describe('Garmin route', () => {
  it('turns the polyline into a track the race analysis reads, with distance, climb and time', () => {
    const gpx = garminRouteGpx(polyline(20))!;
    const track = parseTrack({ name: 'garmin.gpx', bytes: Buffer.from(gpx) }, 'reference');
    expect(track.format).toBe('gpx');
    expect(track.points).toHaveLength(20);
    expect(track.points[0]).toMatchObject({ latitude: 45.1, longitude: 6.2, elevation: 1000 });
    expect(track.points[19]!.time! - track.points[0]!.time!).toBe(19 * 30_000);
  });
  it('has no route without a polyline, with one point, or with only unusable points', () => {
    expect(garminRouteGpx({})).toBeNull();
    expect(garminRouteGpx(null)).toBeNull();
    expect(garminRouteGpx({ geoPolylineDTO: { polyline: null } })).toBeNull();
    expect(garminRouteGpx(polyline(1))).toBeNull();
    expect(garminRouteGpx(polyline(5, { lat: null }))).toBeNull();
    expect(garminRouteGpx(polyline(5, { lat: 91 }))).toBeNull();
    expect(garminRouteGpx(polyline(5, { lon: -181 }))).toBeNull();
  });
  it('reads the numbers Garmin sends as text when they have too many digits for a float', () => {
    const payload = polyline(3);
    payload.geoPolylineDTO.polyline[1] = {
      ...point(1),
      lat: '-45.102000000000004' as unknown as number,
      lon: '6.2010000000000005' as unknown as number,
      altitude: '-12.5000000000001' as unknown as number,
      time: '1792821630000' as unknown as number,
    };
    const gpx = garminRouteGpx(payload)!;
    expect(gpx).toContain('lat="-45.10200000" lon="6.20100000"><ele>-12.500</ele>');
    expect(gpx.match(/<time>/g)).toHaveLength(3);
  });
  it('skips an unusable point and keeps the others', () => {
    const payload = polyline(4);
    payload.geoPolylineDTO.polyline[1] = { ...point(1), lat: 'x' as unknown as number };
    expect(garminRouteGpx(payload)!.match(/<trkpt /g)).toHaveLength(3);
  });
  it('leaves out the time when any point has none, and the elevation when it is missing', () => {
    const payload = polyline(4);
    payload.geoPolylineDTO.polyline[2] = { ...point(2), time: null as unknown as number };
    expect(garminRouteGpx(payload)).not.toContain('<time>');
    expect(garminRouteGpx(polyline(3, { altitude: null }))).not.toContain('<ele>');
    expect(garminRouteGpx(polyline(3, { time: 1e20 }))).not.toContain('<time>');
  });
});
