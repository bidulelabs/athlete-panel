import { describe, expect, it } from 'vitest';
import { raceFileLimit } from '@athlete-panel/contracts';
import { extractGarminActivity } from '../../plugins/garmin/route';
import { parseTrack, recordingGpx } from '../../plugins/race-analysis/parse';
import { activityZip, outdoorFit } from '../fixtures/garmin-archive';

describe('Garmin race archives', () => {
  it('converts the original zipped FIT to just the GPS geometry, elevation and time', async () => {
    const file = await extractGarminActivity(activityZip(outdoorFit()));
    expect(file!.name).toBe('activity.fit');
    const gpx = recordingGpx(file!);
    expect(gpx).not.toMatch(/private-watch|heartRate|extensions/);
    const { points } = parseTrack({ name: 'route.gpx', bytes: Buffer.from(gpx) }, 'course');
    expect(points).toHaveLength(30);
    expect(points[0]!.latitude).toBeCloseTo(45, 6);
    expect(points[0]!.longitude).toBeCloseTo(6, 6);
    expect(points[0]!.elevation).toBe(900);
    expect(points[29]!.time! - points[0]!.time!).toBe(29 * 60_000);
  });
  it('keeps GPX segment breaks, strips metadata, and leaves absent measurements unknown', async () => {
    const source = Buffer.from(
      '<gpx><metadata><name>Private</name></metadata><trk><trkseg><trkpt lat="45" lon="6"/></trkseg><trkseg><trkpt lat="46" lon="7"/></trkseg></trk></gpx>',
    );
    const file = await extractGarminActivity(activityZip(source, 'original.gpx', true));
    const gpx = recordingGpx(file!);
    expect(gpx).toContain('</trkseg><trkseg>');
    expect(gpx).not.toMatch(/Private|<time>|<ele>/);
  });
  it('rejects invalid archives, paths, unsupported files and archives with multiple entries', async () => {
    const fit = outdoorFit();
    await expect(extractGarminActivity(Buffer.from('invalid'))).rejects.toThrow();
    await expect(extractGarminActivity(activityZip(fit, '../private.fit'))).rejects.toThrow();
    for (const name of ['private/1.fit', 'activity.zip', 'track.exe', 'track.tcx'])
      expect(await extractGarminActivity(activityZip(fit, name))).toBeNull();
    const multiple = activityZip(fit);
    multiple.writeUInt16LE(2, multiple.length - 12);
    expect(await extractGarminActivity(multiple)).toBeNull();
  });
  it('refuses oversized or corrupt content before storing any GPX', async () => {
    const oversized = activityZip(Buffer.alloc(raceFileLimit + 1));
    expect(await extractGarminActivity(oversized)).toBeNull();
    const zip = activityZip(outdoorFit());
    const central = zip.readUInt32LE(zip.length - 6);
    zip.writeUInt32LE(0, central + 16);
    expect(await extractGarminActivity(zip)).toBeNull();
    const badFit = await extractGarminActivity(activityZip(Buffer.from('not a FIT')));
    expect(() => recordingGpx(badFit!)).toThrow();
  });
});
