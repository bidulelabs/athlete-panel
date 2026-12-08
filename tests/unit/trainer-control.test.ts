import { describe, expect, it, vi } from 'vitest';
import type { WorkoutPrescription } from '@athlete-panel/contracts';
import {
  FTMS_CONTROL_POINT_UUID,
  FTMS_FEATURE_UUID,
  FTMS_INDOOR_BIKE_DATA_UUID,
  FTMS_OPCODE,
  FTMS_RESULT,
  FTMS_SERVICE_UUID,
  FTMS_STATUS_UUID,
  FTMS_SUPPORTED_POWER_RANGE_UUID,
  clampTargetPower,
  computeCrankCadenceRpm,
  encodeIndoorBikeSimulation,
  encodeRequestControl,
  encodeSetTargetPower,
  encodeSetTargetResistance,
  encodeStartOrResume,
  encodeStopOrPause,
  parseControlPointResponse,
  parseCyclingPowerMeasurement,
  parseFitnessMachineFeature,
  parseFitnessMachineStatus,
  parseIndoorBikeData,
  parseSupportedPowerRange,
  parseSupportedResistanceRange,
  slopeToResistanceLevel,
} from '../../personal-plugins/trainer-control/ftms';
import {
  DEFAULT_SLOPE_PERCENT,
  buildTrainerPlan,
  createQuickErgPlan,
  resolveSegmentTarget,
} from '../../personal-plugins/trainer-control/timeline';
import {
  RollingPowerWindow,
  adjustBias,
  adjustQuickWatts,
  adjustSlope,
  createSessionState,
  currentSegment,
  jumpToSegment,
  nextSegment,
  pauseSession,
  previousSegment,
  resetBias,
  resolveActiveCommand,
  selectResistanceMode,
  setQuickMode,
  setSlope,
  startSession,
  tickSession,
  toggleBailout,
  toggleBandErg,
} from '../../personal-plugins/trainer-control/engine';
import {
  GattWriteQueue,
  WebBluetoothTrainerTransport,
  isWebBluetoothSupported,
  type BluetoothCharacteristicLike,
  type BluetoothDeviceLike,
  type BluetoothLike,
  type TrainerTransportEvent,
} from '../../personal-plugins/trainer-control/transport';

function makeCyclingWorkout(
  steps: WorkoutPrescription['steps'],
  overrides: Partial<WorkoutPrescription> = {},
): WorkoutPrescription {
  return {
    title: 'Sweet Spot 3×10',
    kind: 'workout',
    sport: 'cycling',
    sportSubgroup: 'virtual_ride',
    notes: 'Stay seated on the recoveries.',
    steps,
    exercises: [],
    ...overrides,
  };
}

describe('FTMS binary codec (ftms.ts)', () => {
  it('encodes control opcodes, target power clamping, resistance, and simulation parameters', () => {
    expect([...encodeRequestControl()]).toEqual([0x00]);
    expect([...encodeStartOrResume()]).toEqual([0x07]);
    expect([...encodeStopOrPause('stop')]).toEqual([0x08, 0x01]);
    expect([...encodeStopOrPause('pause')]).toEqual([0x08, 0x02]);

    // 250 W -> 0x00FA little-endian = [0x05, 0xFA, 0x00]
    expect([...encodeSetTargetPower(250)]).toEqual([0x05, 0xfa, 0x00]);
    // Clamped & snapped to trainer range (50..1500 W in 5 W increments)
    expect(clampTargetPower(248, { minWatts: 50, maxWatts: 1500, incrementWatts: 5 })).toBe(250);
    expect(clampTargetPower(10, { minWatts: 50, maxWatts: 1500, incrementWatts: 5 })).toBe(50);
    expect(clampTargetPower(2500, { minWatts: 50, maxWatts: 1500, incrementWatts: 5 })).toBe(1500);
    expect([
      ...encodeSetTargetPower(1800, { minWatts: 0, maxWatts: 1500, incrementWatts: 1 }),
    ]).toEqual([0x05, 0xdc, 0x05]);

    // Simulation: +2.5% grade (250 -> 0x00FA), 0 wind, Crr 0.0040 (40), Cw 0.51 (51)
    expect([...encodeIndoorBikeSimulation({ gradePercent: 2.5 })]).toEqual([
      0x11, 0x00, 0x00, 0xfa, 0x00, 40, 51,
    ]);
    // Negative grade: -1.5% (-150 -> 0xFF6A little-endian = 0x6A, 0xFF)
    expect([...encodeIndoorBikeSimulation({ gradePercent: -1.5 })]).toEqual([
      0x11, 0x00, 0x00, 0x6a, 0xff, 40, 51,
    ]);

    // Fallback resistance level
    expect([...encodeSetTargetResistance(4.5)]).toEqual([0x04, 45]);
    expect(slopeToResistanceLevel(5, { minLevel: 0, maxLevel: 10, incrementLevel: 0.5 })).toBe(5);
  });

  it('parses Fitness Machine Feature (0x2ACC), Power Range (0x2AD8), and Control Point Response (0x2AD9)', () => {
    const featureBytes = new Uint8Array(8);
    const featureView = new DataView(featureBytes.buffer);
    // Machine features: bit 1 (cadence) | bit 14 (power measurement)
    featureView.setUint32(0, (1 << 1) | (1 << 14), true);
    // Target features: bit 2 (resistance) | bit 3 (power target) | bit 13 (simulation)
    featureView.setUint32(4, (1 << 2) | (1 << 3) | (1 << 13), true);
    expect(parseFitnessMachineFeature(featureBytes)).toMatchObject({
      cadenceSupported: true,
      powerMeasurementSupported: true,
      resistanceTargetSupported: true,
      powerTargetSupported: true,
      simulationSupported: true,
    });

    const powerRange = new Uint8Array(6);
    const prView = new DataView(powerRange.buffer);
    prView.setInt16(0, 0, true);
    prView.setInt16(2, 1800, true);
    prView.setUint16(4, 1, true);
    expect(parseSupportedPowerRange(powerRange)).toEqual({
      minWatts: 0,
      maxWatts: 1800,
      incrementWatts: 1,
    });

    const resRange = new Uint8Array(6);
    const rrView = new DataView(resRange.buffer);
    rrView.setInt16(0, 0, true);
    rrView.setInt16(2, 100, true);
    rrView.setUint16(4, 5, true);
    expect(parseSupportedResistanceRange(resRange)).toEqual({
      minLevel: 0,
      maxLevel: 10,
      incrementLevel: 0.5,
    });

    expect(
      parseControlPointResponse(
        new Uint8Array([0x80, FTMS_OPCODE.requestControl, FTMS_RESULT.success]),
      ),
    ).toMatchObject({
      requestOpcode: 0x00,
      resultCode: 0x01,
      ok: true,
    });
    expect(
      parseControlPointResponse(
        new Uint8Array([0x80, FTMS_OPCODE.setTargetPower, FTMS_RESULT.controlNotPermitted]),
      ),
    ).toMatchObject({
      requestOpcode: 0x05,
      resultCode: 0x05,
      ok: false,
    });
  });

  it('parses Indoor Bike Data (0x2AD2) with inverted bit 0, cadence, power, 5-byte energy, and passive HR', () => {
    // Typical KICKR CORE packet: flags = 0x0044 (bit 0 = 0 speed present, bit 2 = cadence, bit 6 = power)
    const kickr = new Uint8Array(8);
    const kv = new DataView(kickr.buffer);
    kv.setUint16(0, 0x0044, true);
    kv.setUint16(2, 3250, true); // 32.50 km/h
    kv.setUint16(4, 184, true); // 92.0 rpm
    kv.setInt16(6, 245, true); // 245 W
    expect(parseIndoorBikeData(kickr)).toEqual({
      speedKph: 32.5,
      cadenceRpm: 92,
      totalDistanceMeters: null,
      resistanceLevel: null,
      powerWatts: 245,
      heartRateBpm: null,
      elapsedSeconds: null,
      remainingSeconds: null,
    });

    // Inverted bit 0 = 1 (speed omitted), bit 2 (cadence), bit 6 (power), bit 8 (5-byte energy), bit 9 (HR)
    const withEnergyAndHr = new Uint8Array(2 + 2 + 2 + 5 + 1);
    const ev = new DataView(withEnergyAndHr.buffer);
    ev.setUint16(0, 0x0001 | 0x0004 | 0x0040 | 0x0100 | 0x0200, true);
    ev.setUint16(2, 170, true); // 85.0 rpm
    ev.setInt16(4, 210, true); // 210 W
    ev.setUint16(6, 320, true); // total energy
    ev.setUint16(8, 600, true); // energy/hr
    ev.setUint8(10, 10); // energy/min
    ev.setUint8(11, 152); // 152 bpm
    expect(parseIndoorBikeData(withEnergyAndHr)).toEqual({
      speedKph: null,
      cadenceRpm: 85,
      totalDistanceMeters: null,
      resistanceLevel: null,
      powerWatts: 210,
      heartRateBpm: 152,
      elapsedSeconds: null,
      remainingSeconds: null,
    });

    // Truncated packet returns null safely
    expect(parseIndoorBikeData(new Uint8Array([0x44, 0x00, 0x01]))).toBeNull();
  });

  it('parses FTMS Status (0x2ADA) and Cycling Power Measurement (0x2A63) fallback', () => {
    expect(parseFitnessMachineStatus(new Uint8Array([0xff]))).toEqual({ kind: 'control-lost' });
    expect(parseFitnessMachineStatus(new Uint8Array([0x08, 0xc8, 0x00]))).toEqual({
      kind: 'target-power-changed',
      watts: 200,
    });

    // CPS with crank revolution data (bit 5 = 0x0020)
    const cps = new Uint8Array(8);
    const cv = new DataView(cps.buffer);
    cv.setUint16(0, 0x0020, true);
    cv.setInt16(2, 230, true);
    cv.setUint16(4, 120, true);
    cv.setUint16(6, 4096, true);
    expect(parseCyclingPowerMeasurement(cps)).toEqual({
      powerWatts: 230,
      crankRevolutions: 120,
      lastCrankEventTime1024: 4096,
    });

    // 1.5 revs in 1.0 s (1024 ticks) = 90 rpm, including uint16 wraparound
    expect(
      computeCrankCadenceRpm(
        { revolutions: 65535, eventTime1024: 65000 },
        { revolutions: 2, eventTime1024: (65000 + 2048) & 0xffff },
      ),
    ).toBe(90);
  });
});

describe('GATT write queue & WebBluetoothTrainerTransport (transport.ts)', () => {
  it('serializes writes single-flight and coalesces rapid target updates', async () => {
    const queue = new GattWriteQueue(1000);
    const executed: string[] = [];
    let releaseFirst!: () => void;

    const p1 = queue.enqueue(
      () =>
        new Promise<void>((resolve) => {
          executed.push('first');
          releaseFirst = resolve;
        }),
      'target',
    );
    const p2 = queue.enqueue(async () => {
      executed.push('stale-210');
    }, 'target');
    const p3 = queue.enqueue(async () => {
      executed.push('stale-220');
    }, 'target');
    const p4 = queue.enqueue(async () => {
      executed.push('final-230');
    }, 'target');

    expect(executed).toEqual(['first']);
    releaseFirst();
    await Promise.all([p1, p2, p3, p4]);
    expect(executed).toEqual(['first', 'final-230']);
  });

  it('subscribes to 0x2AD9 indications before 0x00 Request Control and 0x07 Start/Resume', async () => {
    const log: string[] = [];
    const listeners = new Map<number, Set<(event: Event) => void>>();

    const makeChar = (
      uuid: number,
      readBytes?: Uint8Array,
      onWrite?: (bytes: Uint8Array) => void,
    ): BluetoothCharacteristicLike => ({
      async readValue() {
        return new DataView((readBytes ?? new Uint8Array()).buffer);
      },
      async startNotifications() {
        log.push(`notify:0x${uuid.toString(16)}`);
        return this;
      },
      async writeValueWithResponse(value: Uint8Array) {
        log.push(`write:0x${uuid.toString(16)}:${[...value].join(',')}`);
        onWrite?.(value);
      },
      addEventListener(type: string, cb: (event: Event) => void) {
        if (type !== 'characteristicvaluechanged') return;
        let set = listeners.get(uuid);
        if (!set) {
          set = new Set();
          listeners.set(uuid, set);
        }
        set.add(cb);
      },
      removeEventListener(type: string, cb: (event: Event) => void) {
        if (type !== 'characteristicvaluechanged') return;
        listeners.get(uuid)?.delete(cb);
      },
    });

    const emitChar = (uuid: number, bytes: Uint8Array) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const event = { target: { value: view } } as unknown as Event;
      for (const cb of listeners.get(uuid) ?? []) cb(event);
    };

    const featureBytes = new Uint8Array(8);
    new DataView(featureBytes.buffer).setUint32(4, (1 << 3) | (1 << 13), true);
    const powerRangeBytes = new Uint8Array(6);
    const prv = new DataView(powerRangeBytes.buffer);
    prv.setInt16(0, 40, true);
    prv.setInt16(2, 1200, true);
    prv.setUint16(4, 1, true);

    const chars = new Map<number, BluetoothCharacteristicLike>([
      [FTMS_FEATURE_UUID, makeChar(FTMS_FEATURE_UUID, featureBytes)],
      [FTMS_SUPPORTED_POWER_RANGE_UUID, makeChar(FTMS_SUPPORTED_POWER_RANGE_UUID, powerRangeBytes)],
      [FTMS_INDOOR_BIKE_DATA_UUID, makeChar(FTMS_INDOOR_BIKE_DATA_UUID)],
      [FTMS_STATUS_UUID, makeChar(FTMS_STATUS_UUID)],
      [
        FTMS_CONTROL_POINT_UUID,
        makeChar(FTMS_CONTROL_POINT_UUID, undefined, (bytes) => {
          const opcode = bytes[0] ?? 0;
          queueMicrotask(() => {
            emitChar(FTMS_CONTROL_POINT_UUID, new Uint8Array([0x80, opcode, FTMS_RESULT.success]));
          });
        }),
      ],
    ]);

    const device: BluetoothDeviceLike = {
      id: 'kickr-1',
      name: 'KICKR CORE 5B2A',
      gatt: {
        connected: false,
        async connect() {
          this.connected = true;
          return this;
        },
        disconnect() {
          this.connected = false;
        },
        async getPrimaryService(uuid: number | string) {
          if (uuid !== FTMS_SERVICE_UUID) throw new Error('Optional service absent');
          return {
            async getCharacteristic(charUuid: number | string) {
              const found = chars.get(Number(charUuid));
              if (!found) throw new Error('Missing characteristic');
              return found;
            },
          };
        },
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const bluetooth: BluetoothLike = {
      async requestDevice() {
        return device;
      },
    };

    expect(isWebBluetoothSupported({ bluetooth })).toBe(true);
    expect(isWebBluetoothSupported({})).toBe(false);

    const transport = new WebBluetoothTrainerTransport(() => bluetooth);
    const events: TrainerTransportEvent[] = [];
    transport.subscribe((event) => events.push(event));

    const info = await transport.connect();
    expect(info.name).toBe('KICKR CORE 5B2A');
    expect(info.powerRange).toEqual({ minWatts: 40, maxWatts: 1200, incrementWatts: 1 });

    // Confirm 0x2AD9 indications came BEFORE 0x00 Request Control and 0x07 Start/Resume
    const notifyIdx = log.indexOf('notify:0x2ad9');
    const reqIdx = log.indexOf('write:0x2ad9:0');
    const startIdx = log.indexOf('write:0x2ad9:7');
    expect(notifyIdx).toBeGreaterThanOrEqual(0);
    expect(reqIdx).toBeGreaterThan(notifyIdx);
    expect(startIdx).toBeGreaterThan(reqIdx);

    // Clamping + duplicate write suppression
    await transport.setTargetPower(20); // clamped to min 40 W
    await transport.setTargetPower(40); // duplicate -> suppressed
    expect(log.filter((entry) => entry.startsWith('write:0x2ad9:5,'))).toEqual([
      'write:0x2ad9:5,40,0',
    ]);

    // Release load -> 0x11 at 0% grade
    await transport.releaseLoad();
    expect(log.at(-1)).toBe('write:0x2ad9:17,0,0,0,0,40,51');

    // Control lost via 0x2ADA -> event emitted -> reclaimControl re-runs 0x00 & 0x07
    emitChar(FTMS_STATUS_UUID, new Uint8Array([0xff]));
    expect(events.some((e) => e.type === 'control-lost')).toBe(true);
    await transport.reclaimControl();
    expect(log.slice(-2)).toEqual(['write:0x2ad9:0', 'write:0x2ad9:7']);

    await transport.disconnect();
  });
});

describe('Workout timeline expansion (timeline.ts)', () => {
  it('supports fixed watts and watt-range blocks without FTP, defaulting bands to slope with ERG midpoint', () => {
    const workout = makeCyclingWorkout([
      {
        kind: 'warmup',
        durationSeconds: 300,
        distanceMeters: null,
        notes: 'Easy spin',
        target: { kind: 'powerWatts', min: 180, max: 220 },
      },
      {
        kind: 'work',
        durationSeconds: 600,
        distanceMeters: null,
        notes: '',
        target: { kind: 'powerWatts', min: 240, max: 240 },
      },
    ]);

    const result = buildTrainerPlan(workout, null);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plan.usesFtp).toBe(false);
    expect(result.plan.hasBands).toBe(true);
    expect(result.plan.timedTotalSeconds).toBe(900);
    const band = result.plan.segments[0]!;
    expect(band.effort).toEqual({
      kind: 'band',
      minWatts: 180,
      maxWatts: 220,
      midpointWatts: 200,
      label: '180–220 W',
    });

    // Default slope mode on watt-range band
    expect(
      resolveSegmentTarget(band, 10, {
        biasPercent: 100,
        bailoutToSlope: false,
        bandUseErg: false,
        slopePercent: DEFAULT_SLOPE_PERCENT,
      }),
    ).toEqual({ mode: 'slope', gradePercent: 0.5 });

    // 1-tap toggle to ERG midpoint (200 W)
    expect(
      resolveSegmentTarget(band, 10, {
        biasPercent: 100,
        bailoutToSlope: false,
        bandUseErg: true,
        slopePercent: DEFAULT_SLOPE_PERCENT,
      }),
    ).toEqual({ mode: 'erg', watts: 200 });
  });

  it('requires FTP for % FTP and ramps, interpolates ramps smoothly, and supports lap steps & >250 blocks', () => {
    const workout = makeCyclingWorkout([
      {
        kind: 'warmup',
        durationSeconds: 61,
        distanceMeters: null,
        notes: '',
        target: { kind: 'powerRampPercentFtp', startPercent: 50, endPercent: 100 },
      },
      {
        kind: 'repeat',
        times: 2,
        steps: [
          {
            kind: 'work',
            durationSeconds: 120,
            distanceMeters: null,
            notes: '',
            target: { kind: 'powerPercentFtp', percent: 90 },
          },
          {
            kind: 'recovery',
            durationSeconds: null,
            distanceMeters: null,
            endsOnLapButton: true,
            notes: 'Spin until recovered',
            target: { kind: 'heartRateBpm', min: 120, max: 135 },
          },
        ],
      },
    ]);

    const missingFtp = buildTrainerPlan(workout, null);
    expect(missingFtp.ok).toBe(false);
    if (!missingFtp.ok) {
      expect(missingFtp.issues[0]?.link?.href).toBe('/settings');
    }

    const withFtp = buildTrainerPlan(workout, 280);
    expect(withFtp.ok).toBe(true);
    if (!withFtp.ok) return;

    expect(withFtp.plan.hasOpenSegments).toBe(true);
    expect(withFtp.plan.segments).toHaveLength(5);

    // Ramp from 50% (140 W) to 100% (280 W) over 61 s -> midpoint at offset 30 s = 210 W
    const ramp = withFtp.plan.segments[0]!;
    expect(
      resolveSegmentTarget(ramp, 0, {
        biasPercent: 100,
        bailoutToSlope: false,
        bandUseErg: false,
        slopePercent: 0.5,
      }),
    ).toEqual({ mode: 'erg', watts: 140 });
    expect(
      resolveSegmentTarget(ramp, 30, {
        biasPercent: 100,
        bailoutToSlope: false,
        bandUseErg: false,
        slopePercent: 0.5,
      }),
    ).toEqual({ mode: 'erg', watts: 210 });
    expect(
      resolveSegmentTarget(ramp, 60, {
        biasPercent: 100,
        bailoutToSlope: false,
        bandUseErg: false,
        slopePercent: 0.5,
      }),
    ).toEqual({ mode: 'erg', watts: 280 });

    // Lap step with HR target maps to open Free-ride slope segment
    const lapStep = withFtp.plan.segments[2]!;
    expect(lapStep.durationSeconds).toBeNull();
    expect(lapStep.endsOnLapButton).toBe(true);
    expect(lapStep.effort.kind).toBe('free');
  });
});

describe('Trainer session engine (engine.ts)', () => {
  it('advances wall-clock timers, emits 3-2-1 cues, releases load on pause, and handles bias/bailout/skip', () => {
    const workout = makeCyclingWorkout([
      {
        kind: 'warmup',
        durationSeconds: 10,
        distanceMeters: null,
        notes: '',
        target: { kind: 'powerWatts', min: 150, max: 150 },
      },
      {
        kind: 'work',
        durationSeconds: 10,
        distanceMeters: null,
        notes: '',
        target: { kind: 'powerWatts', min: 200, max: 240 },
      },
    ]);
    const built = buildTrainerPlan(workout, null);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    let state = createSessionState(built.plan);
    expect(resolveActiveCommand(state)).toBeNull();

    state = startSession(state, 1000);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'erg', watts: 150 });

    // +5% bias -> 158 W
    state = adjustBias(state, 5);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'erg', watts: 158 });
    state = resetBias(state);

    // Bailout switches ERG block to slope
    state = toggleBailout(state);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'slope', gradePercent: 0.5 });
    state = adjustSlope(state, 0.5);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'slope', gradePercent: 1 });
    state = toggleBailout(state);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'erg', watts: 150 });

    // Countdown cues at 3, 2, 1 seconds remaining
    let tick = tickSession(state, 8100); // 7.1 s elapsed -> 3 s remaining
    expect(tick.cues).toEqual(['3']);
    tick = tickSession(tick.state, 9100); // 2 s remaining
    expect(tick.cues).toEqual(['2']);
    tick = tickSession(tick.state, 10100); // 1 s remaining
    expect(tick.cues).toEqual(['1']);

    // Crosses into segment 2 (watt-range 200-240 W -> ERG-first midpoint 220 W, toggleable to Slope)
    tick = tickSession(tick.state, 11500);
    expect(tick.cues).toEqual(['change']);
    expect(tick.state.segmentIndex).toBe(1);
    expect(currentSegment(tick.state)?.effort.kind).toBe('band');
    expect(resolveActiveCommand(tick.state)).toEqual({ mode: 'erg', watts: 220 });

    state = selectResistanceMode(tick.state, 'slope');
    expect(resolveActiveCommand(state)).toEqual({ mode: 'slope', gradePercent: 1 });
    state = setSlope(state, 3.5);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'slope', gradePercent: 3.5 });
    state = toggleBandErg(state);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'erg', watts: 220 });

    // Pause releases load (null command)
    state = pauseSession(state, 12500);
    expect(resolveActiveCommand(state)).toBeNull();

    // Previous within <= 3 s steps back to segment 0; jump works cleanly
    state = previousSegment(state, 12500);
    expect(state.segmentIndex).toBe(0);
    state = nextSegment(state, 12500);
    expect(state.segmentIndex).toBe(1);
    state = jumpToSegment(state, 0, 12500);
    expect(state.segmentIndex).toBe(0);
  });

  it('supports Quick ERG / Slope steppers and 3-second rolling power smoothing', () => {
    let state = createSessionState(createQuickErgPlan(160, 'erg'), { quickWatts: 160 });
    state = startSession(state, 0);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'erg', watts: 160 });
    state = adjustQuickWatts(state, 10);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'erg', watts: 170 });
    state = setQuickMode(state, 'slope');
    expect(resolveActiveCommand(state)).toEqual({ mode: 'slope', gradePercent: 0.5 });

    const smoother = new RollingPowerWindow(3000);
    expect(smoother.push(200, 1000)).toBe(200);
    expect(smoother.push(230, 2000)).toBe(215);
    expect(smoother.push(260, 3000)).toBe(230);
    // Sample at t=1000 expires once t=4500 (> 3000 ms window)
    expect(smoother.push(260, 4500)).toBe(250);
  });
});
