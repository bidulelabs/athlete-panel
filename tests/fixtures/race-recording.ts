import { Encoder, Profile, type FileIdMesg, type EventMesg, type RecordMesg } from '@garmin/fitsdk';

export function recordedFit(
  gps: boolean | 'stationary' | 'short' = true,
  date = '2024-06-02',
  options: { sensors?: boolean; pause?: boolean; missingFix?: number } = {},
) {
  const encoder = new Encoder();
  const time = (seconds: number) => new Date(Date.parse(date + 'T07:00:00Z') + seconds * 1000);
  const identity: FileIdMesg = { type: 'activity', timeCreated: time(0) };
  encoder.onMesg(Profile.MesgNum.FILE_ID, identity);
  function timer(seconds: number, eventType: EventMesg['eventType']) {
    const event: EventMesg = { event: 'timer', eventType, timestamp: time(seconds) };
    encoder.onMesg(Profile.MesgNum.EVENT, event);
  }
  timer(0, 'start');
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
