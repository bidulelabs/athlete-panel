import { groundDistance, minimumTrackMeters } from './geometry';
import { RecordingBuilder } from './recording-data';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { Decoder, Stream } from '@garmin/fitsdk';
import { courseWaypointLimit, raceFileLimit, racePointLimit } from '@athlete-panel/contracts';
import { AppError, assert } from '../../packages/host/src/errors';
import type { UploadedFile } from '../../packages/plugin-sdk/src';

export type SourcePoint = {
  latitude: number;
  longitude: number;
  elevation: number | null;
  time: number | null;
  segment: number;
};
export type SourceWaypoint = { name: string; latitude: number; longitude: number };
export type ParsedTrack = {
  points: SourcePoint[];
  waypoints: SourceWaypoint[];
  elapsedSeconds: number | null;
  format: 'gpx' | 'fit';
};
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
function numeric(value: unknown): number | null {
  if (
    typeof value !== 'number' &&
    (typeof value !== 'string' ||
      value.length > 40 ||
      !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))
  )
    return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function timestamp(value: unknown): number | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value !== 'string' || value.length > 40 || !/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value))
    return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}
function point(
  latitude: number | null,
  longitude: number | null,
  elevation: number | null,
  time: number | null,
  segment: number,
): SourcePoint {
  assert(
    latitude !== null &&
      longitude !== null &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180,
    'invalid_coordinates',
    'The file contains invalid coordinates. Export a fresh track and try again.',
  );
  assert(
    elevation === null || (elevation >= -500 && elevation <= 9000),
    'invalid_elevation',
    'The file contains an elevation outside the supported −500 to 9,000 m range.',
  );
  return { latitude, longitude, elevation, time, segment };
}
const waypointNameLimit = 80;
const xmlEntities: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};
function namedWaypoints(values: unknown[]): SourceWaypoint[] {
  const waypoints: SourceWaypoint[] = [];
  for (const value of values) {
    const waypoint = object(value);
    const latitude = numeric(waypoint['@_lat']),
      longitude = numeric(waypoint['@_lon']);
    const name =
      typeof waypoint.name === 'string'
        ? waypoint.name
            .replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => xmlEntities[entity]!)
            .replace(/\s+/g, ' ')
            .trim()
        : '';
    if (
      latitude === null ||
      longitude === null ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      name === '' ||
      name.length > waypointNameLimit
    )
      continue;
    waypoints.push({ name, latitude, longitude });
    if (waypoints.length === courseWaypointLimit) break;
  }
  return waypoints;
}
function elapsed(points: SourcePoint[]): number | null {
  if (
    points.some((p, i) => p.time === null || (i > 0 && p.time < (points[i - 1]?.time ?? Infinity)))
  )
    return null;
  const seconds = ((points.at(-1)?.time ?? 0) - (points[0]?.time ?? 0)) / 1000;
  return seconds > 0 && seconds <= 30 * 86400 ? seconds : null;
}
function checkXml(text: string) {
  assert(
    !/<!DOCTYPE|<!ENTITY/i.test(text),
    'unsupported_xml',
    'GPX files with document types or entity declarations are not supported.',
  );
  let depth = 0;
  // Advance once through the source, including malformed comments and quoted attributes.
  // Bound nesting before building the object tree; never retry a delimiter at every '<'.
  for (let offset = 0; offset < text.length;) {
    const start = text.indexOf('<', offset);
    if (start === -1) break;
    const delimiter = text.startsWith('<!--', start)
      ? '-->'
      : text.startsWith('<![CDATA[', start)
        ? ']]>'
        : text.startsWith('<?', start)
          ? '?>'
          : null;
    if (delimiter) {
      const end = text.indexOf(delimiter, start + 2);
      assert(
        end !== -1,
        'invalid_gpx',
        'This file is not valid GPX XML. Export it again and retry.',
      );
      offset = end + delimiter.length;
      continue;
    }
    let end = start + 1;
    let quote: string | null = null;
    for (; end < text.length; end++) {
      const character = text[end];
      if (quote) {
        if (character === quote) quote = null;
      } else if (character === '"' || character === "'") quote = character;
      else if (character === '>') break;
    }
    assert(
      end < text.length,
      'invalid_gpx',
      'This file is not valid GPX XML. Export it again and retry.',
    );
    if (text[start + 1] === '/') depth--;
    else if (text[end - 1] !== '/') depth++;
    assert(
      depth <= 64,
      'xml_depth',
      'This GPX has too many nested elements. Export a simpler track.',
    );
    offset = end + 1;
  }
  assert(
    XMLValidator.validate(text) === true,
    'invalid_gpx',
    'This file is not valid GPX XML. Export it again and retry.',
  );
}
function parseGpx(bytes: Uint8Array, recording?: RecordingBuilder): ParsedTrack {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new AppError('invalid_gpx', 'Choose a GPX file encoded as UTF-8.');
  }
  checkXml(text);
  const parser = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    parseTagValue: false,
    processEntities: false,
    isArray: (name) => ['trk', 'trkseg', 'trkpt', 'rte', 'rtept', 'wpt'].includes(name),
  });
  const root = object(parser.parse(text));
  assert(
    root.gpx && typeof root.gpx === 'object',
    'invalid_gpx',
    'This XML file does not contain a GPX track.',
  );
  const gpx = object(root.gpx),
    tracks = array(gpx.trk),
    routes = array(gpx.rte);
  assert(
    tracks.length + routes.length === 1,
    'ambiguous_track',
    'Choose a GPX with one track or one route. Export the intended course separately.',
  );
  const segments = tracks.length
    ? array(object(tracks[0]).trkseg).map((s) => array(object(s).trkpt))
    : [array(object(routes[0]).rtept)];
  assert(
    segments.length <= 100,
    'too_many_segments',
    'Choose a track with no more than 100 segments.',
  );
  const points: SourcePoint[] = [];
  segments.forEach((values, segment) => {
    for (const value of values) {
      assert(
        points.length < racePointLimit,
        'too_many_points',
        `Choose a track with no more than ${racePointLimit.toLocaleString('en')} points.`,
      );
      const p = object(value);
      assert(
        p.ele === undefined || numeric(p.ele) !== null,
        'invalid_elevation',
        'An elevation value is invalid. Export the track again.',
      );
      const sample = point(
        numeric(p['@_lat']),
        numeric(p['@_lon']),
        numeric(p.ele),
        timestamp(p.time),
        segment,
      );
      points.push(sample);
      if (recording) {
        assert(
          p.time === undefined || sample.time !== null,
          'invalid_recording_time',
          'Check the GPX timestamp and time zone.',
        );
        const ext = object(object(p.extensions).TrackPointExtension);
        recording.add(
          sample.time,
          segment,
          sample.latitude,
          sample.longitude,
          sample.elevation,
          null,
          numeric(ext.hr),
          numeric(ext.cad),
          numeric(ext.atemp),
        );
      }
    }
  });
  return {
    points,
    waypoints: namedWaypoints(array(gpx.wpt)),
    elapsedSeconds: elapsed(points),
    format: 'gpx',
  };
}
function parseFit(bytes: Uint8Array, recording?: RecordingBuilder): ParsedTrack {
  const decoder = new Decoder(Stream.fromBuffer(Buffer.from(bytes)));
  assert(
    decoder.isFIT() && decoder.checkIntegrity(),
    'invalid_fit',
    'This FIT file is incomplete or damaged. Export it again.',
  );
  let count = 0;
  const result = decoder.read({
    applyScaleAndOffset: true,
    convertDateTimesToDates: true,
    convertTypesToStrings: true,
    includeUnknownData: false,
    mergeHeartRates: false,
    mesgListener: () => {
      assert(
        ++count <= 300000,
        'too_many_records',
        'This FIT file has too many records. Export one effort separately.',
      );
    },
  });
  // Decoder.read catches listener exceptions; preserve our limit error before its generic error.
  assert(
    count <= 300000,
    'too_many_records',
    'This FIT file has too many records. Export one effort separately.',
  );
  assert(
    result.errors.length === 0,
    'invalid_fit',
    'This FIT file could not be decoded completely. Export it again.',
  );
  assert(
    (result.messages.sessionMesgs?.length ?? 0) <= 1,
    'multiple_efforts',
    'Choose a FIT file containing one effort, not a multisport session.',
  );
  if (recording) {
    const type = result.messages.fileIdMesgs?.[0]?.type;
    assert(
      (type === undefined || type === 'activity') &&
        (result.messages.fileIdMesgs?.length ?? 0) <= 1 &&
        result.messages.sessionMesgs?.[0]?.sport !== 'multisport',
      'invalid_fit',
      'Choose one recorded FIT activity.',
    );
    for (const e of result.messages.eventMesgs ?? []) {
      if (e.event === 'timer') recording.timer(timestamp(e.timestamp), e.eventType);
    }
  }
  const records = result.messages.recordMesgs ?? [];
  assert(
    records.length <= racePointLimit,
    'too_many_points',
    `Choose a FIT with no more than ${racePointLimit.toLocaleString('en')} records.`,
  );
  const points: SourcePoint[] = [];
  for (const record of records) {
    const lat = numeric(record.positionLat),
      lon = numeric(record.positionLong);
    const time = timestamp(record.timestamp);
    const elevation = numeric(record.enhancedAltitude) ?? numeric(record.altitude);
    const position =
      lat === null || lon === null
        ? null
        : point((lat * 180) / 2 ** 31, (lon * 180) / 2 ** 31, elevation, time, 0);
    if (position) points.push(position);
    recording?.add(
      time,
      0,
      position?.latitude ?? null,
      position?.longitude ?? null,
      elevation,
      numeric(record.distance),
      numeric(record.heartRate),
      numeric(record.cadence),
      numeric(record.temperature),
    );
  }
  assert(
    recording || points.length >= 2,
    'fit_without_route',
    'This FIT has no usable outdoor GPS track. Choose a recorded outdoor effort or a GPX file.',
  );
  const sessionElapsed = numeric(result.messages.sessionMesgs?.[0]?.totalElapsedTime);
  return {
    points,
    waypoints: [],
    elapsedSeconds:
      sessionElapsed !== null && sessionElapsed > 0 && sessionElapsed <= 30 * 86400
        ? sessionElapsed
        : elapsed(points),
    format: 'fit',
  };
}
function parse(
  file: UploadedFile,
  purpose: 'course' | 'reference',
  recording?: RecordingBuilder,
): ParsedTrack {
  assert(
    file.bytes.byteLength > 0 && file.bytes.byteLength <= raceFileLimit,
    'file_size',
    'Choose a non-empty file up to 10 MiB.',
  );
  const format = file.name.toLowerCase().split('.').at(-1);
  assert(
    format === 'gpx' || (format === 'fit' && purpose === 'reference'),
    'file_type',
    purpose === 'course' ? 'Choose a .gpx course file.' : 'Choose a .gpx or .fit reference effort.',
  );
  try {
    const result =
      format === 'fit' ? parseFit(file.bytes, recording) : parseGpx(file.bytes, recording);
    assert(
      (recording && format === 'fit') || result.points.length >= 2,
      'empty_track',
      'The file needs at least two GPS points.',
    );
    return result;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      'invalid_track',
      'The file could not be read. Export a fresh GPX or FIT and try again.',
    );
  }
}

export function parseTrack(file: UploadedFile, purpose: 'course' | 'reference') {
  return parse(file, purpose);
}

const coordinate = (degrees: number) => degrees.toFixed(8);

// Apply the same distance floor as analyzeTrack to the coordinates the GPX
// will actually store. Device distance can increase while the GPS stays still.
function hasFitRoute(points: SourcePoint[]) {
  let distance = 0;
  let previous: SourcePoint | undefined;
  for (const point of points) {
    const current = {
      ...point,
      latitude: Number(coordinate(point.latitude)),
      longitude: Number(coordinate(point.longitude)),
    };
    if (previous && previous.segment === current.segment) {
      distance += groundDistance(previous, current);
      if (distance >= minimumTrackMeters) return true;
    }
    previous = current;
  }
  return false;
}

export function decodeRecording(file: UploadedFile) {
  const builder = new RecordingBuilder();
  const track = parse(file, 'reference', builder);
  const normalized = builder.finish(track.format);
  const hasRoute = track.format === 'gpx' || hasFitRoute(track.points);
  const { series, elapsedSeconds, recordedPauses } = normalized.coverage;
  assert(
    hasRoute || (elapsedSeconds && (Object.keys(series).length > 0 || recordedPauses?.count)),
    'empty_recording',
    'Choose a recording with a route or timestamped measurements.',
  );
  return { normalized, gpx: hasRoute ? geometryGpx(track.points) : null };
}

// Only previously saved provider GPX is eligible for this fallback. Early versions
// accepted clock corrections. Keep the map, never fabricate a timeline by sorting.
export function decodeStoredRoute(gpx: string) {
  const file = { name: 'route.gpx', bytes: Buffer.from(gpx) };
  try {
    const decoded = decodeRecording(file);
    return { gpx: decoded.gpx!, measurements: decoded.normalized };
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'invalid_recording_time') throw error;
    const { points } = parseTrack(file, 'course');
    for (const point of points) point.time = null;
    return { gpx: geometryGpx(points), measurements: null };
  }
}

// Keep only validated route geometry. Source filenames, GPX metadata and FIT
// sensor streams are not part of the private activity route or the race asset.
export function recordingGpx(file: UploadedFile): string {
  return geometryGpx(parseTrack(file, 'reference').points);
}
function geometryGpx(points: SourcePoint[]) {
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Athlete Panel" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>',
  ];
  let segment = points[0]!.segment;
  for (const point of points) {
    if (point.segment !== segment) {
      xml.push('</trkseg><trkseg>');
      segment = point.segment;
    }
    xml.push(`<trkpt lat="${coordinate(point.latitude)}" lon="${coordinate(point.longitude)}">`);
    if (point.elevation !== null) xml.push(`<ele>${point.elevation.toFixed(3)}</ele>`);
    if (point.time !== null) xml.push(`<time>${new Date(point.time).toISOString()}</time>`);
    xml.push('</trkpt>');
  }
  xml.push('</trkseg></trk></gpx>');
  const gpx = xml.join('');
  assert(
    Buffer.byteLength(gpx) <= raceFileLimit,
    'file_size',
    'The recorded track exceeds 10 MiB.',
  );
  return gpx;
}
