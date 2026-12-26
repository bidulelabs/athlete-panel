import {
  Encoder,
  Profile,
  Utils,
  type ActivityMesg,
  type FileIdMesg,
  type LapMesg,
  type RecordMesg,
  type SessionMesg,
  type Types,
} from '@garmin/fitsdk';

/** FIT counts seconds from 1989-12-31T00:00:00Z; a local timestamp is that count in local time. */
export const FIT_EPOCH_MS = Utils.FIT_EPOCH_MS;

export const fitLocalTimestamp = (localWallTime: string) =>
  (Date.parse(localWallTime) - FIT_EPOCH_MS) / 1000;

export type RideFixture = {
  /** Omitted so the file carries no device serial, exercising the identity fallback. */
  serialNumber?: number | null;
  timeCreated?: string;
  startTime?: string;
  elapsedSeconds?: number | null;
  timerSeconds?: number | null;
  /**
   * The session's end moment as the device's own clock showed it, written as a
   * pseudo-UTC instant. The default is two hours ahead of UTC.
   */
  localWallTime?: string | null;
  sport?: Types.Sport;
  subSport?: Types.SubSport;
  points?: number;
  power?: boolean;
  sessions?: number;
  manufacturer?: Types.Manufacturer;
  productName?: string;
  /** Whether the records carry a heart rate at all, for a ride recorded without a strap. */
  heartRate?: boolean;
  cadence?: boolean;
  speed?: boolean;
  /** Cumulative distance on each record, which is what places a sample on a course. */
  distance?: boolean;
  /** Laps of equal length marked over the recording. None by default. */
  laps?: number;
  /**
   * A stretch of records, from this index to the next five, where the strap says nothing: the
   * device writes nought beats, which is a dropout and must never be read back as a reading.
   */
  heartRateDropoutFrom?: number | null;
  /** Seconds between records. One is a normal recording. */
  recordSeconds?: number;
  /**
   * Metres climbed per record. The default climbs steadily, which a long recording cannot do
   * without leaving the altitudes a recording is allowed to carry.
   */
  altitudeStep?: number;
  /**
   * A stretch where the device wrote no record at all, as `[from, count]` in record indexes:
   * the recording stopped rather than a sensor dropping out, which readers treat differently.
   */
  recordGap?: [number, number] | null;
};

/**
 * A synthetic ride recorded by a bike computer: one session, one second per record.
 * No real ride data and no real account ever appears in a fixture.
 */
export function rideFit(options: RideFixture = {}): Uint8Array {
  const {
    serialNumber = 3456789012,
    timeCreated = '2026-10-24T05:59:00Z',
    startTime = '2026-10-24T06:00:00Z',
    elapsedSeconds = 7200,
    timerSeconds = 7010,
    localWallTime = '2026-10-24T10:00:00Z',
    sport = 'cycling',
    subSport = 'road',
    points = 30,
    power = true,
    sessions = 1,
    manufacturer = 'igpsport',
    productName = 'iGS630',
    heartRate = true,
    cadence = true,
    speed = true,
    distance = true,
    laps = 0,
    heartRateDropoutFrom = null,
    recordSeconds = 1,
    altitudeStep = 2,
    recordGap = null,
  } = options;
  const encoder = new Encoder();
  const fileId: FileIdMesg = {
    type: 'activity',
    manufacturer,
    productName,
    timeCreated: new Date(timeCreated),
    ...(serialNumber === null ? {} : { serialNumber }),
  };
  encoder.onMesg(Profile.MesgNum.FILE_ID, fileId);
  const start = Date.parse(startTime);
  const dropped = (index: number) =>
    heartRateDropoutFrom !== null &&
    index >= heartRateDropoutFrom &&
    index < heartRateDropoutFrom + 5;
  for (let index = 0; index < points; index++) {
    // The device wrote nothing here: no record, rather than a record with nothing in it.
    if (recordGap && index >= recordGap[0] && index < recordGap[0] + recordGap[1]) continue;
    const record: RecordMesg = {
      timestamp: new Date(start + index * recordSeconds * 1000),
      positionLat: Math.round(((45.1 + index * 0.0005) * 2 ** 31) / 180),
      positionLong: Math.round(((6.2 + index * 0.0003) * 2 ** 31) / 180),
      altitude: 900 + index * altitudeStep,
      // Nought beats is what a head unit writes when the strap drops out, not a heart rate.
      ...(heartRate ? { heartRate: dropped(index) ? 0 : 140 + (index % 7) } : {}),
      ...(cadence ? { cadence: 86 } : {}),
      ...(speed ? { enhancedSpeed: 8 + (index % 3) * 0.5 } : {}),
      ...(distance ? { distance: index * recordSeconds * 8 } : {}),
      ...(power ? { power: 205 + (index % 11) } : {}),
    };
    encoder.onMesg(Profile.MesgNum.RECORD, record);
  }
  // Laps of equal length over the recording, each message stamped at the lap's end.
  for (let index = 0; index < laps; index++) {
    const spanSeconds = (points * recordSeconds) / laps;
    const lap: LapMesg = {
      timestamp: new Date(start + (index + 1) * spanSeconds * 1000 - 1000),
      startTime: new Date(start + index * spanSeconds * 1000),
      totalElapsedTime: spanSeconds,
    };
    encoder.onMesg(Profile.MesgNum.LAP, lap);
  }
  const end = start + (elapsedSeconds ?? timerSeconds ?? points * recordSeconds) * 1000;
  for (let index = 0; index < sessions; index++) {
    const session: SessionMesg = {
      timestamp: new Date(end),
      startTime: new Date(start + index * 1000),
      sport,
      subSport,
      ...(elapsedSeconds !== null && { totalElapsedTime: elapsedSeconds }),
      ...(timerSeconds !== null && { totalTimerTime: timerSeconds }),
      totalDistance: 58_400,
      totalAscent: 812,
      totalDescent: 806,
      avgHeartRate: 143,
      maxHeartRate: 176,
      ...(power
        ? {
            avgPower: 207,
            normalizedPower: 224,
            trainingStressScore: 94.6,
            intensityFactor: 0.812,
          }
        : {}),
    };
    encoder.onMesg(Profile.MesgNum.SESSION, session);
  }
  const activity: ActivityMesg = {
    timestamp: new Date(end),
    numSessions: sessions,
    type: 'manual',
    event: 'activity',
    ...(localWallTime === null
      ? {}
      : { localTimestamp: fitLocalTimestamp(localWallTime) as unknown as Date }),
  };
  encoder.onMesg(Profile.MesgNum.ACTIVITY, activity);
  return encoder.close();
}

/** The `{code, message, data}` envelope every iGPSPORT gateway answer is wrapped in. */
export const igpsportEnvelope = (data: unknown, code = 0) => ({ code, message: 'ok', data });

export const igpsportLogin = (accessToken = 'synthetic-access-token-0123456789') =>
  igpsportEnvelope({ access_token: accessToken, expires_in: 7200 });

export const igpsportRideRow = (rideId: number, day = '2026-10-24') => ({
  rideId,
  title: `Synthetic ride ${rideId}`,
  startTime: `${day} 08:00:00`,
  totalDistance: 58_400,
});

export const igpsportRideList = (rows: ReturnType<typeof igpsportRideRow>[], total = rows.length) =>
  igpsportEnvelope({ rows, total, pageNo: 1, pageSize: 20 });
