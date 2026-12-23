import { afterEach, expect, it, vi } from 'vitest';
import { powerZoneBoundsSchema, trainerRideSchema } from '@athlete-panel/contracts';
import { powerBounds, zoneNumber } from '../../plugins/training/public/shared';
import {
  currentHeart,
  HeartSensor,
  parseHeartRate,
} from '../../personal-plugins/trainer-control/heart-rate';
import { createQuickErgPlan } from '../../personal-plugins/trainer-control/timeline';
import {
  createSessionState,
  finishSession,
  startSession,
  resolveActiveCommand,
  tickSession,
} from '../../personal-plugins/trainer-control/engine';
import { RideSamples } from '../../personal-plugins/trainer-control/recording';

afterEach(() => {
  vi.useRealTimers();
});
it('uses inclusive FTP bounds and requires increasing overrides', () => {
  const zones = powerBounds(200);
  expect(zones).toEqual([110, 150, 180, 210, 240, 300]);
  expect([110, 111, 301].map((w) => zoneNumber(w, zones))).toEqual([1, 2, 7]);
  expect(zoneNumber(120, powerBounds(null))).toBeNull();
  expect(zoneNumber(120, powerBounds(200, [60, 75, 90, 105, 130, 160]))).toBe(1);
  expect(powerZoneBoundsSchema.safeParse([55, 55, 90, 105, 130, 160]).success).toBe(false);
});
it('reads 8- and 16-bit BPM and rejects malformed or lost-contact packets', () => {
  const parse = (...bytes: number[]) => parseHeartRate(new DataView(new Uint8Array(bytes).buffer));
  expect(parse(0, 142)).toBe(142);
  expect(parse(1, 2, 1)).toBe(258);
  expect(parse(6, 130)).toBe(130);
  for (const packet of [[], [1, 2], [4, 143], [0, 0], [1, 255, 255]])
    expect(parse(...packet)).toBeNull();
  const direct = { bpm: 145, at: 0 },
    relay = { bpm: 130, at: 1000 };
  expect(currentHeart(direct, relay, 4000)?.source).toBe('sensor');
  expect(currentHeart(direct, relay, 5000)?.source).toBe('trainer');
  expect(currentHeart(direct, relay, 6000)).toBeNull();
});
it('resubscribes after an HR loss and cancels pending retries on manual disconnect', async () => {
  vi.useFakeTimers();
  const stream = new (class extends EventTarget {
    value = new DataView(Uint8Array.of(0, 137).buffer);
    async readValue() {
      return this.value;
    }
    async startNotifications() {
      return this;
    }
  })();
  const gatt = {
    connected: true,
    async connect() {
      return this;
    },
    disconnect: vi.fn(),
    async getPrimaryService(uuid: number | string) {
      expect(uuid).toBe(0x180d);
      return {
        async getCharacteristic(id: number | string) {
          expect(id).toBe(0x2a37);
          return stream;
        },
      };
    },
  };
  const device = Object.assign(new EventTarget(), { name: 'Strap', id: 'hr', gatt });
  const status = vi.fn(),
    read = vi.fn();
  const sensor = new HeartSensor(status, read);
  const bluetooth = { requestDevice: vi.fn(async () => device) };
  await sensor.connect('trainer', bluetooth);
  expect(bluetooth.requestDevice).toHaveBeenCalledWith({ filters: [{ services: [0x180d] }] });
  device.dispatchEvent(new Event('gattserverdisconnected'));
  expect(read).toHaveBeenLastCalledWith(null);
  expect(status).toHaveBeenLastCalledWith('reconnecting', 'Strap');
  await vi.advanceTimersByTimeAsync(1000);
  expect(status).toHaveBeenLastCalledWith('connected', 'Strap');
  stream.dispatchEvent(new Event('characteristicvaluechanged'));
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 137 }));
  device.dispatchEvent(new Event('gattserverdisconnected'));
  sensor.disconnect();
  await vi.advanceTimersByTimeAsync(20000);
  expect(status).toHaveBeenLastCalledWith('off');
  expect(bluetooth.requestDevice).toHaveBeenCalledTimes(1);
});
it('records only fresh samples on the active clock, preserving zero watts and gaps', () => {
  const plan = { ...createQuickErgPlan(180), kind: 'workout' as const };
  const running = startSession(createSessionState(plan), 1000);
  const samples = new RideSamples(1000, null);
  samples.record(0, 1000, { at: 1000, bpm: 140 }, { at: 1000, watts: 200 });
  samples.record(1000, 1000, { at: 1000, bpm: 140 }, { at: 1000, watts: 200 });
  samples.record(2000, 9000, { at: 8000, bpm: 160 }, { at: 8000, watts: 300 });
  samples.record(3100, 9000, { at: 10100, bpm: 155 }, { at: 10100, watts: 0 });
  const end = finishSession(tickSession(running, 4000).state, 4500);
  expect(resolveActiveCommand(end)).toBeNull();
  const ride = trainerRideSchema.parse(samples.finish(end));
  expect(ride).toMatchObject({
    durationSeconds: 4,
    partial: true,
    heartSamples: [
      [0, 140],
      [3, 155],
    ],
    averagePowerWatts: 100,
  });
  expect(trainerRideSchema.safeParse({ ...ride, heartSamples: [[4, 133]] }).success).toBe(false);
  expect(
    trainerRideSchema.safeParse({
      ...ride,
      heartSamples: [
        [0, 133],
        [0, 130],
      ],
    }).success,
  ).toBe(false);
  expect(startSession(end, 5000).endedEarly).toBe(false);
});

it('leaves a sensor spike out of the recorded watts and still saves the ride', () => {
  // FTMS reports instantaneous power as a signed 16-bit value, so a spike can read far above
  // what the power store accepts. Carrying one into the series would make the whole ride fail
  // validation — losing its heart readings and its summary too, and losing them for good, since
  // the offline queue retries the same payload until the server takes it.
  const plan = { ...createQuickErgPlan(600), kind: 'workout' as const };
  const running = startSession(createSessionState(plan), 1000);
  const samples = new RideSamples(1000, null);
  samples.record(0, 1000, { at: 1000, bpm: 140 }, { at: 1000, watts: 200 });
  samples.record(1000, 1000, null, { at: 2000, watts: 30000 });
  samples.record(2000, 1000, null, { at: 3000, watts: 2500 });
  samples.record(3000, 1000, { at: 4000, bpm: 150 }, { at: 4000, watts: 210 });
  const ride = samples.finish(finishSession(tickSession(running, 4000).state, 4500));
  // The spike's second is a gap, not a clamped 2500 W the rider never held.
  expect(ride.powerSamples).toEqual([
    [0, 200],
    [2, 2500],
    [3, 210],
  ]);
  expect(trainerRideSchema.safeParse(ride).success).toBe(true);
  expect(ride.heartSamples).toEqual([
    [0, 140],
    [3, 150],
  ]);
  // The average leaves the spike out too. A pacing plan replays a past course at this figure,
  // so one wild reading in the sum would hand the plan an hour the rider never rode: here it
  // would read 8228 W instead of the 970 W of the three readings that were real.
  expect(ride.averagePowerWatts).toBe(970);
});
