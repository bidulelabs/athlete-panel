import { Encoder, Profile, type FileIdMesg, type EventMesg, type RecordMesg } from '@garmin/fitsdk';

function startFit(date: string) {
  const encoder = new Encoder();
  const time = (seconds: number) => new Date(Date.parse(date + 'T07:00:00Z') + seconds * 1000);
  const identity: FileIdMesg = { type: 'activity', timeCreated: time(0) };
  encoder.onMesg(Profile.MesgNum.FILE_ID, identity);
  function timer(seconds: number, eventType: EventMesg['eventType']) {
    const event: EventMesg = { event: 'timer', eventType, timestamp: time(seconds) };
    encoder.onMesg(Profile.MesgNum.EVENT, event);
  }
  timer(0, 'start');
  return { encoder, time, timer };
}

// Equal 3 km sections at 5:00/km and 5:20/km. Only the second 90 s break
// has a timer stop. The replacement covers the same distances without that stop.
export function comparisonFit(date: string, withStop: boolean) {
  const { encoder, time, timer } = startFit(date);
  let seconds = 0;
  for (let distance = 0; distance <= 15000; distance += 100) {
    if (distance) seconds += distance > 12000 ? 32 : 30;
    const sample = () => {
      const record: RecordMesg = {
        timestamp: time(seconds),
        distance,
        positionLat: Math.round(((45 + distance / 111195) * 2 ** 31) / 180),
        positionLong: Math.round((6 * 2 ** 31) / 180),
        heartRate: 140,
        cadence: 80,
      };
      encoder.onMesg(Profile.MesgNum.RECORD, record);
    };
    sample();
    if (distance === 8000 || (distance === 13000 && withStop)) {
      if (distance === 13000) timer(seconds, 'stopAll');
      seconds += 90;
      if (distance === 13000) timer(seconds, 'start');
      sample();
    }
  }
  timer(seconds, 'stop');
  return encoder.close();
}

export function recordedFit(
  gps: boolean | 'stationary' | 'short' = true,
  date = '2024-06-02',
  options: { sensors?: boolean; pause?: boolean; missingFix?: number } = {},
) {
  const { encoder, time, timer } = startFit(date);
  for (const [i, t] of [0, 30, 60, 150, 180, 210].entries()) {
    if (i === 3 && options.pause !== false) {
      timer(60, 'stopAll');
      timer(150, 'start');
    }
    const distance = i < 3 ? i * 100 : (i - 1) * 100;
    const gpsMeters = gps === 'stationary' ? 0 : gps === 'short' ? distance / 8 : distance;
    const record: RecordMesg = {
      timestamp: time(t),
      ...(options.sensors !== false && {
        distance,
        altitude: 400 + i,
        cadence: i === 3 ? 0 : 80,
        ...(i !== 2 && { heartRate: 130 + i }),
      }),
      ...(gps &&
        i !== options.missingFix && {
          positionLat: Math.round(((45 + gpsMeters / 111195) * 2 ** 31) / 180),
          positionLong: Math.round((6 * 2 ** 31) / 180),
        }),
    };
    encoder.onMesg(Profile.MesgNum.RECORD, record);
  }
  timer(210, 'stop');
  return { name: 'personal-watch.fit', bytes: encoder.close() };
}

// Two 1 km ascents with complete timing. The later edition has a faster
// second half and a slower second ascent, both within and across editions.
export function editionFit(date: string, later: boolean) {
  const { encoder, time, timer } = startFit(date);
  const times = later
    ? [230, 600, 230, 220, 200, 200, 660, 180, 180, 160]
    : [230, 610, 230, 220, 200, 220, 620, 230, 225, 230];
  const heights = [950, 910, 1060, 995, 950, 905, 895, 1045, 920, 810, 690];
  let cumulative = 0;
  for (let i = 0; i <= 200; i++) {
    const k = Math.min(9, Math.floor(i / 20)),
      fraction = (i - k * 20) / 20;
    const seconds = cumulative + Math.round(times[k]! * fraction);
    const record: RecordMesg = {
      timestamp: time(seconds),
      distance: i * 50,
      altitude: heights[k]! + (heights[k + 1]! - heights[k]!) * fraction,
      positionLat: Math.round(((45 + (i * 50) / 111195) * 2 ** 31) / 180),
      positionLong: Math.round((6 * 2 ** 31) / 180),
      heartRate: 145 + (i % 8),
      cadence: 80,
    };
    encoder.onMesg(Profile.MesgNum.RECORD, record);
    if (i % 20 === 19 && i < 199) cumulative += times[k]!;
    if (i === 200) timer(seconds, 'stop');
  }
  return encoder.close();
}
