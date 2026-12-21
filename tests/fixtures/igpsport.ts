import {
  Encoder,
  Profile,
  Utils,
  type ActivityMesg,
  type FileIdMesg,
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
    localWallTime = '2026-10-24T10:00:00Z',
    sport = 'cycling',
    subSport = 'road',
    points = 30,
    power = true,
    sessions = 1,
    manufacturer = 'igpsport',
    productName = 'iGS630',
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
  for (let index = 0; index < points; index++) {
    const record: RecordMesg = {
      timestamp: new Date(start + index * 1000),
      positionLat: Math.round(((45.1 + index * 0.0005) * 2 ** 31) / 180),
      positionLong: Math.round(((6.2 + index * 0.0003) * 2 ** 31) / 180),
      altitude: 900 + index * 2,
      heartRate: 140 + (index % 7),
      cadence: 86,
      ...(power ? { power: 205 + (index % 11) } : {}),
    };
    encoder.onMesg(Profile.MesgNum.RECORD, record);
  }
  const end = start + 7200_000;
  for (let index = 0; index < sessions; index++) {
    const session: SessionMesg = {
      timestamp: new Date(end),
      startTime: new Date(start + index * 1000),
      sport,
      subSport,
      totalElapsedTime: 7200,
      totalTimerTime: 7010,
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
