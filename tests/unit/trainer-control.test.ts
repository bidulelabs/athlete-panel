import { describe, expect, it, vi } from 'vitest';
import type { WorkoutPrescription } from '@athlete-panel/contracts';
import {
  CPS_MEASUREMENT_UUID,
  CPS_SERVICE_UUID,
  FTMS_CONTROL_POINT_UUID,
  FTMS_FEATURE_UUID,
  FTMS_INDOOR_BIKE_DATA_UUID,
  FTMS_OPCODE,
  FTMS_RESULT,
  FTMS_SERVICE_UUID,
  FTMS_STATUS_UUID,
  FTMS_SUPPORTED_POWER_RANGE_UUID,
  FTMS_SUPPORTED_RESISTANCE_RANGE_UUID,
  clampTargetPower,
  clampTargetResistance,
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
  resetSession,
  resolveActiveCommand,
  selectResistanceMode,
  setBailout,
  setBandUseErg,
  setQuickMode,
  setSlope,
  startSession,
  tickFromTelemetry,
  tickSession,
  toggleBailout,
  toggleBandErg,
} from '../../personal-plugins/trainer-control/engine';
import {
  GattWriteQueue,
  GattWriteTimeoutError,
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
    expect(clampTargetPower(Number.NaN, { minWatts: 50, maxWatts: 1500, incrementWatts: 5 })).toBe(
      50,
    );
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

    // Fallback resistance level: SINT16 little-endian at 0.1 resolution matching 0x2AD6
    expect([...encodeSetTargetResistance(4.5)]).toEqual([0x04, 45, 0x00]);
    expect([
      ...encodeSetTargetResistance(50, { minLevel: 0, maxLevel: 100, incrementLevel: 0.5 }),
    ]).toEqual([0x04, 0xf4, 0x01]);
    expect([
      ...encodeSetTargetResistance(-2.5, { minLevel: -10, maxLevel: 100, incrementLevel: 0.5 }),
    ]).toEqual([0x04, 0xe7, 0xff]);
    expect(clampTargetResistance(0, { minLevel: 1, maxLevel: 20, incrementLevel: 1 })).toBe(1);
    expect([
      ...encodeSetTargetResistance(0, { minLevel: 1, maxLevel: 20, incrementLevel: 1 }),
    ]).toEqual([0x04, 10, 0x00]);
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

    expect(parseFitnessMachineFeature(new Uint8Array(7))).toBeNull();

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
    const invertedPowerRange = new Uint8Array(6);
    const iprView = new DataView(invertedPowerRange.buffer);
    iprView.setInt16(0, 500, true);
    iprView.setInt16(2, 200, true);
    iprView.setUint16(4, 1, true);
    expect(parseSupportedPowerRange(invertedPowerRange)).toBeNull();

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
    expect(parseSupportedResistanceRange(new Uint8Array(5))).toBeNull();
    const invertedResRange = new Uint8Array(6);
    const irrView = new DataView(invertedResRange.buffer);
    irrView.setInt16(0, 200, true);
    irrView.setInt16(2, 100, true);
    irrView.setUint16(4, 5, true);
    expect(parseSupportedResistanceRange(invertedResRange)).toBeNull();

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

  function createMockFtmsDevice(options?: {
    id?: string;
    name?: string;
    targetFeatures?: number;
    powerRange?: [number, number, number];
    resistanceRange?: [number, number, number];
    onControlWrite?: (
      bytes: Uint8Array,
      emitChar: (uuid: number, data: Uint8Array) => void,
    ) => void;
  }) {
    const log: string[] = [];
    const writes: number[][] = [];
    const charListeners = new Map<number, Set<(event: Event) => void>>();
    const deviceListeners = new Set<(event: Event) => void>();
    const disconnectSpy = vi.fn();

    const emitChar = (uuid: number, bytes: Uint8Array) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const event = { target: { value: view } } as unknown as Event;
      for (const cb of charListeners.get(uuid) ?? []) cb(event);
    };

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
        let set = charListeners.get(uuid);
        if (!set) {
          set = new Set();
          charListeners.set(uuid, set);
        }
        set.add(cb);
      },
      removeEventListener(type: string, cb: (event: Event) => void) {
        if (type !== 'characteristicvaluechanged') return;
        charListeners.get(uuid)?.delete(cb);
      },
    });

    const chars = new Map<number, BluetoothCharacteristicLike>([
      [FTMS_INDOOR_BIKE_DATA_UUID, makeChar(FTMS_INDOOR_BIKE_DATA_UUID)],
      [FTMS_STATUS_UUID, makeChar(FTMS_STATUS_UUID)],
      [
        FTMS_CONTROL_POINT_UUID,
        makeChar(FTMS_CONTROL_POINT_UUID, undefined, (bytes) => {
          writes.push([...bytes]);
          if (options?.onControlWrite) {
            options.onControlWrite(bytes, emitChar);
            return;
          }
          const opcode = bytes[0] ?? 0;
          queueMicrotask(() => {
            emitChar(FTMS_CONTROL_POINT_UUID, new Uint8Array([0x80, opcode, FTMS_RESULT.success]));
          });
        }),
      ],
    ]);

    if (options?.targetFeatures !== undefined) {
      const featureBytes = new Uint8Array(8);
      new DataView(featureBytes.buffer).setUint32(4, options.targetFeatures, true);
      chars.set(FTMS_FEATURE_UUID, makeChar(FTMS_FEATURE_UUID, featureBytes));
    }
    if (options?.powerRange) {
      const [min, max, inc] = options.powerRange;
      const bytes = new Uint8Array(6);
      const view = new DataView(bytes.buffer);
      view.setInt16(0, min, true);
      view.setInt16(2, max, true);
      view.setUint16(4, inc, true);
      chars.set(FTMS_SUPPORTED_POWER_RANGE_UUID, makeChar(FTMS_SUPPORTED_POWER_RANGE_UUID, bytes));
    }
    if (options?.resistanceRange) {
      const [min, max, inc] = options.resistanceRange;
      const bytes = new Uint8Array(6);
      const view = new DataView(bytes.buffer);
      view.setInt16(0, Math.round(min * 10), true);
      view.setInt16(2, Math.round(max * 10), true);
      view.setUint16(4, Math.round(inc * 10), true);
      chars.set(
        FTMS_SUPPORTED_RESISTANCE_RANGE_UUID,
        makeChar(FTMS_SUPPORTED_RESISTANCE_RANGE_UUID, bytes),
      );
    }

    const device: BluetoothDeviceLike = {
      id: options?.id ?? 'mock-trainer',
      name: options?.name ?? 'KICKR CORE 5B2A',
      gatt: {
        connected: false,
        async connect() {
          this.connected = true;
          log.push('gatt:connect');
          return this;
        },
        disconnect() {
          disconnectSpy();
          this.connected = false;
          log.push('gatt:disconnect');
        },
        async getPrimaryService(uuid: number | string) {
          if (uuid !== FTMS_SERVICE_UUID && uuid !== CPS_SERVICE_UUID) {
            throw new Error('Optional service absent');
          }
          return {
            async getCharacteristic(charUuid: number | string) {
              const found = chars.get(Number(charUuid));
              if (!found) throw new Error('Missing characteristic');
              return found;
            },
          };
        },
      },
      addEventListener(type: string, cb: (event: Event) => void) {
        if (type === 'gattserverdisconnected') deviceListeners.add(cb);
      },
      removeEventListener(type: string, cb: (event: Event) => void) {
        if (type === 'gattserverdisconnected') deviceListeners.delete(cb);
      },
    };

    const bluetooth: BluetoothLike = {
      async requestDevice() {
        return device;
      },
    };

    return {
      bluetooth,
      device,
      chars,
      makeChar,
      log,
      writes,
      charListeners,
      deviceListeners,
      disconnectSpy,
      emitChar,
    };
  }

  it('subscribes to 0x2AD9 indications before 0x00 Request Control and 0x07 Start/Resume', async () => {
    const mock = createMockFtmsDevice({
      id: 'kickr-1',
      name: 'KICKR CORE 5B2A',
      targetFeatures: (1 << 3) | (1 << 13),
      powerRange: [40, 1200, 1],
    });

    expect(isWebBluetoothSupported({ bluetooth: mock.bluetooth })).toBe(true);
    expect(isWebBluetoothSupported({})).toBe(false);

    const transport = new WebBluetoothTrainerTransport(() => mock.bluetooth);
    const events: TrainerTransportEvent[] = [];
    transport.subscribe((event) => events.push(event));

    const info = await transport.connect();
    expect(info.name).toBe('KICKR CORE 5B2A');
    expect(info.powerRange).toEqual({ minWatts: 40, maxWatts: 1200, incrementWatts: 1 });

    // Confirm 0x2AD9 indications came BEFORE 0x00 Request Control and 0x07 Start/Resume
    const notifyIdx = mock.log.indexOf('notify:0x2ad9');
    const reqIdx = mock.log.indexOf('write:0x2ad9:0');
    const startIdx = mock.log.indexOf('write:0x2ad9:7');
    expect(notifyIdx).toBeGreaterThanOrEqual(0);
    expect(reqIdx).toBeGreaterThan(notifyIdx);
    expect(startIdx).toBeGreaterThan(reqIdx);

    // Clamping + duplicate write suppression
    await transport.setTargetPower(20); // clamped to min 40 W
    await transport.setTargetPower(40); // duplicate -> suppressed
    expect(mock.log.filter((entry) => entry.startsWith('write:0x2ad9:5,'))).toEqual([
      'write:0x2ad9:5,40,0',
    ]);

    // Release load -> 0x11 at 0% grade
    await transport.releaseLoad();
    expect(mock.log.at(-1)).toBe('write:0x2ad9:17,0,0,0,0,40,51');

    // Control lost via 0x2ADA -> event emitted -> reclaimControl re-runs 0x00 & 0x07
    mock.emitChar(FTMS_STATUS_UUID, new Uint8Array([0xff]));
    expect(events.some((e) => e.type === 'control-lost')).toBe(true);
    await transport.reclaimControl();
    expect(mock.log.slice(-2)).toEqual(['write:0x2ad9:0', 'write:0x2ad9:7']);

    await transport.disconnect();
  });

  it('halts the write queue on timeout and invalidates the GATT session without overlapping writes', async () => {
    const timedOut = vi.fn();
    const queue = new GattWriteQueue(25, timedOut);
    const executed: string[] = [];

    const first = queue.enqueue(
      () =>
        new Promise<void>(() => {
          executed.push('first');
        }),
    );
    const second = queue.enqueue(async () => {
      executed.push('second');
    });

    await expect(first).rejects.toBeInstanceOf(GattWriteTimeoutError);
    await expect(second).rejects.toBeInstanceOf(GattWriteTimeoutError);
    expect(executed).toEqual(['first']);
    expect(timedOut).toHaveBeenCalledTimes(1);

    // End-to-end transport timeout invalidates GATT, detaches listeners, and never sends queued writes.
    let holdControlAck = false;
    const mock = createMockFtmsDevice({
      id: 'timeout-trainer',
      name: 'Timeout Trainer',
      targetFeatures: (1 << 3) | (1 << 13),
      onControlWrite(bytes, emitChar) {
        if (holdControlAck) return;
        const opcode = bytes[0] ?? 0;
        queueMicrotask(() => {
          emitChar(FTMS_CONTROL_POINT_UUID, new Uint8Array([0x80, opcode, FTMS_RESULT.success]));
        });
      },
    });

    const transport = new WebBluetoothTrainerTransport(() => mock.bluetooth, 30);
    const events: TrainerTransportEvent[] = [];
    transport.subscribe((event) => events.push(event));

    await transport.connect();
    mock.writes.length = 0;
    holdControlAck = true;

    const p180 = transport.setTargetPower(180);
    const p200 = transport.setTargetPower(200);
    await expect(p180).rejects.toBeInstanceOf(GattWriteTimeoutError);
    await expect(p200).rejects.toBeInstanceOf(GattWriteTimeoutError);

    expect(mock.writes).toEqual([[0x05, 180, 0]]);
    expect(mock.device.gatt?.connected).toBe(false);
    expect(mock.charListeners.get(FTMS_CONTROL_POINT_UUID)?.size ?? 0).toBe(0);
    expect(events.some((e) => e.type === 'disconnected' && !e.intentional)).toBe(true);
    expect(events.some((e) => e.type === 'reconnecting')).toBe(true);

    await transport.disconnect();
  });

  it('does not cache superseded target writes or drop a return to a superseded target', async () => {
    let holdPowerAck = false;
    const heldAcks: Array<() => void> = [];
    const mock = createMockFtmsDevice({
      id: 'coalesce-trainer',
      name: 'Coalesce Trainer',
      targetFeatures: (1 << 3) | (1 << 13),
      onControlWrite(bytes, emitChar) {
        const opcode = bytes[0] ?? 0;
        if (holdPowerAck && opcode === FTMS_OPCODE.setTargetPower) {
          holdPowerAck = false;
          heldAcks.push(() => {
            emitChar(FTMS_CONTROL_POINT_UUID, new Uint8Array([0x80, opcode, FTMS_RESULT.success]));
          });
          return;
        }
        queueMicrotask(() => {
          emitChar(FTMS_CONTROL_POINT_UUID, new Uint8Array([0x80, opcode, FTMS_RESULT.success]));
        });
      },
    });

    const transport = new WebBluetoothTrainerTransport(() => mock.bluetooth);
    await transport.connect();
    mock.writes.length = 0;

    // 150 W awaits ack -> 160 W queued -> 170 W supersedes 160 W -> after 160 W resolves, request 160 W again
    holdPowerAck = true;
    const p150 = transport.setTargetPower(150);
    const p160Superseded = transport.setTargetPower(160);
    const p170Superseded = transport.setTargetPower(170);
    await p160Superseded;
    const p160Final = transport.setTargetPower(160);

    heldAcks.shift()?.();
    await Promise.all([p150, p170Superseded, p160Final]);

    expect(mock.writes).toEqual([
      [0x05, 150, 0],
      [0x05, 160, 0],
    ]);

    // Superseded ERG write must not clobber releaseLoad() and block resuming at the same watts
    mock.writes.length = 0;
    holdPowerAck = true;
    const p180 = transport.setTargetPower(180);
    const p190 = transport.setTargetPower(190);
    const pRelease = transport.releaseLoad();
    await p190;
    heldAcks.shift()?.();
    await Promise.all([p180, pRelease]);
    await transport.setTargetPower(190);

    expect(mock.writes.at(-1)).toEqual([0x05, 190, 0]);
    await transport.disconnect();
  });

  it('resumes ERG-only trainers after pause fallback and encodes SINT16 resistance fallback', async () => {
    // Power target ONLY (bit 3): neither simulation (bit 13) nor resistance target (bit 2)
    const ergOnly = createMockFtmsDevice({
      id: 'erg-only-trainer',
      name: 'ERG-Only Trainer',
      targetFeatures: 1 << 3,
    });
    const transport = new WebBluetoothTrainerTransport(() => ergOnly.bluetooth);
    await transport.connect();
    ergOnly.writes.length = 0;

    // Idle releaseLoad sends 0x08 0x02 Pause
    await transport.releaseLoad();
    expect(ergOnly.writes).toEqual([[0x08, 0x02]]);

    // Pressing Play sends 0x07 Start/Resume before 0x05 Set Target Power
    ergOnly.writes.length = 0;
    await transport.setTargetPower(200);
    expect(ergOnly.writes).toEqual([[0x07], [0x05, 200, 0]]);

    // Subsequent target updates while active do not repeat 0x07
    ergOnly.writes.length = 0;
    await transport.setTargetPower(220);
    expect(ergOnly.writes).toEqual([[0x05, 220, 0]]);

    // Switching ERG -> Slope on an ERG-only trainer must release ERG via 0x08 0x02 instead of sending unsupported 0x04
    ergOnly.writes.length = 0;
    await transport.setSimulationGrade(1.5);
    expect(ergOnly.writes).toEqual([[0x08, 0x02]]);

    // Additional slope nudges while already released must not bounce Start/Resume or send 0x04
    ergOnly.writes.length = 0;
    await transport.setSimulationGrade(2.5);
    expect(ergOnly.writes).toEqual([]);

    // Switching back to ERG resumes with 0x07 before setting 300 W
    ergOnly.writes.length = 0;
    await transport.setTargetPower(300);
    expect(ergOnly.writes).toEqual([[0x07], [0x05, 44, 1]]);
    await transport.disconnect();

    // Resistance-fallback trainer encodes SINT16 for both slope (> 25.5) and zero-resistance release
    const resMock = createMockFtmsDevice({
      id: 'res-trainer',
      name: 'Resistance Trainer',
      targetFeatures: (1 << 2) | (1 << 3),
      resistanceRange: [0, 100, 0.5],
    });
    const resTransport = new WebBluetoothTrainerTransport(() => resMock.bluetooth);
    await resTransport.connect();
    resMock.writes.length = 0;
    await resTransport.setSimulationGrade(5); // maps to 50.0 -> 500 = [0x04, 0xf4, 0x01]
    await resTransport.releaseLoad(); // level 0 -> [0x04, 0x00, 0x00]
    expect(resMock.writes).toEqual([
      [0x04, 0xf4, 0x01],
      [0x04, 0x00, 0x00],
    ]);
    await resTransport.disconnect();
  });

  it('distinguishes fresh power from merged watts on either telemetry service', async () => {
    const mock = createMockFtmsDevice();
    mock.chars.set(CPS_MEASUREMENT_UUID, mock.makeChar(CPS_MEASUREMENT_UUID));
    const transport = new WebBluetoothTrainerTransport(() => mock.bluetooth);
    const samples: Array<number | null> = [];
    transport.subscribe((event) => {
      if (event.type === 'telemetry') samples.push(event.powerSampleWatts);
    });
    await transport.connect();
    mock.emitChar(CPS_MEASUREMENT_UUID, new Uint8Array([0, 0, 120, 0]));
    mock.emitChar(FTMS_INDOOR_BIKE_DATA_UUID, new Uint8Array([0, 0, 0, 0])); // speed only
    mock.emitChar(FTMS_INDOOR_BIKE_DATA_UUID, new Uint8Array([0x40, 0, 0, 0, 135, 0]));
    mock.emitChar(CPS_MEASUREMENT_UUID, new Uint8Array([0, 0, 140, 0])); // FTMS now owns watts
    expect(samples).toEqual([120, null, 135, null]);
    await transport.disconnect();
  });

  it('clears cached telemetry across disconnect/reconnect while preserving packet merging within a session', async () => {
    const mock = createMockFtmsDevice({
      id: 'telemetry-trainer',
      name: 'Telemetry Trainer',
      targetFeatures: (1 << 3) | (1 << 13),
    });
    const transport = new WebBluetoothTrainerTransport(() => mock.bluetooth);
    const telemetryEvents: Array<{
      powerWatts: number | null;
      cadenceRpm: number | null;
      speedKph: number | null;
      heartRateBpm: number | null;
    }> = [];
    transport.subscribe((event) => {
      if (event.type === 'telemetry') {
        telemetryEvents.push({
          powerWatts: event.data.powerWatts,
          cadenceRpm: event.data.cadenceRpm,
          speedKph: event.data.speedKph,
          heartRateBpm: event.data.heartRateBpm,
        });
      }
    });

    const fullPacket = new Uint8Array(9);
    const fv = new DataView(fullPacket.buffer);
    fv.setUint16(0, 0x0044 | 0x0200, true); // speed (bit 0 = 0), cadence, power, HR
    fv.setUint16(2, 3000, true); // 30.0 km/h
    fv.setUint16(4, 180, true); // 90 rpm
    fv.setInt16(6, 200, true); // 200 W
    fv.setUint8(8, 148); // 148 bpm

    const speedOnlyPacket = (speedCentikph: number) => {
      const buf = new Uint8Array(4);
      const dv = new DataView(buf.buffer);
      dv.setUint16(0, 0x0000, true); // speed only (bit 0 = 0, no power/cadence/HR)
      dv.setUint16(2, speedCentikph, true);
      return buf;
    };

    await transport.connect();
    mock.emitChar(FTMS_INDOOR_BIKE_DATA_UUID, fullPacket);
    // Within the same session, omitting power/cadence/HR preserves prior fields
    mock.emitChar(FTMS_INDOOR_BIKE_DATA_UUID, speedOnlyPacket(3100));
    expect(telemetryEvents).toEqual([
      { speedKph: 30, cadenceRpm: 90, powerWatts: 200, heartRateBpm: 148 },
      { speedKph: 31, cadenceRpm: 90, powerWatts: 200, heartRateBpm: 148 },
    ]);

    // Disconnect and start a new GATT session: omitted fields must stay null, never stale
    await transport.disconnect();
    telemetryEvents.length = 0;
    await transport.connect();
    mock.emitChar(FTMS_INDOOR_BIKE_DATA_UUID, speedOnlyPacket(2800));
    expect(telemetryEvents).toEqual([
      { speedKph: 28, cadenceRpm: null, powerWatts: null, heartRateBpm: null },
    ]);

    await transport.disconnect();
  });

  it('waits for an executed load release before disconnecting even when another releaseLoad overlaps', async () => {
    let holdPowerAck = false;
    const heldAcks: Array<() => void> = [];
    const mock = createMockFtmsDevice({
      id: 'disconnect-race-trainer',
      name: 'Disconnect Race Trainer',
      targetFeatures: (1 << 3) | (1 << 13),
      onControlWrite(bytes, emitChar) {
        const opcode = bytes[0] ?? 0;
        if (holdPowerAck && opcode === FTMS_OPCODE.setTargetPower) {
          holdPowerAck = false;
          heldAcks.push(() => {
            emitChar(FTMS_CONTROL_POINT_UUID, new Uint8Array([0x80, opcode, FTMS_RESULT.success]));
          });
          return;
        }
        queueMicrotask(() => {
          emitChar(FTMS_CONTROL_POINT_UUID, new Uint8Array([0x80, opcode, FTMS_RESULT.success]));
        });
      },
    });

    const transport = new WebBluetoothTrainerTransport(() => mock.bluetooth);
    // releaseLoad() must report false when disconnected rather than falsely claiming acknowledgement
    expect(await transport.releaseLoad()).toBe(false);
    await transport.connect();
    mock.writes.length = 0;
    mock.log.length = 0;

    // Hold 300 W acknowledgement while Disconnect + paused-state releaseLoad() + duplicate disconnect fire
    holdPowerAck = true;
    const p300 = transport.setTargetPower(300);
    const pDisconnect = transport.disconnect();
    const pExternalRelease = transport.releaseLoad();
    const pDuplicateDisconnect = transport.disconnect();

    heldAcks.shift()?.();
    const [, externalReleaseAcked] = await Promise.all([
      p300,
      pExternalRelease,
      pDisconnect,
      pDuplicateDisconnect,
    ]);
    expect(externalReleaseAcked).toBe(false);

    expect(mock.writes).toEqual([
      [0x05, 44, 1],
      [0x11, 0, 0, 0, 0, 40, 51],
    ]);
    const releaseIdx = mock.log.indexOf('write:0x2ad9:17,0,0,0,0,40,51');
    const disconnectIdx = mock.log.indexOf('gatt:disconnect');
    expect(releaseIdx).toBeGreaterThanOrEqual(0);
    expect(disconnectIdx).toBeGreaterThan(releaseIdx);
    expect(mock.device.gatt?.connected).toBe(false);

    // Synchronous disconnect() while already disconnected must clear disconnectPromise so later disconnects still release load and close GATT
    await transport.disconnect();
    await transport.connect();
    mock.writes.length = 0;
    mock.log.length = 0;
    await transport.setTargetPower(300);
    expect(await transport.releaseLoad()).toBe(true);
    await transport.disconnect();
    expect(mock.writes).toEqual([
      [0x05, 44, 1],
      [0x11, 0, 0, 0, 0, 40, 51],
      [0x11, 0, 0, 0, 0, 40, 51],
    ]);
    expect(mock.device.gatt?.connected).toBe(false);
  });

  it('closes GATT and detaches listeners without auto-reconnecting when initial handshake fails', async () => {
    const mock = createMockFtmsDevice({
      id: 'busy-trainer',
      name: 'Busy Trainer',
      onControlWrite(bytes, emitChar) {
        const opcode = bytes[0] ?? 0;
        queueMicrotask(() => {
          emitChar(
            FTMS_CONTROL_POINT_UUID,
            new Uint8Array([0x80, opcode, FTMS_RESULT.controlNotPermitted]),
          );
        });
      },
    });

    const transport = new WebBluetoothTrainerTransport(() => mock.bluetooth);
    const events: TrainerTransportEvent[] = [];
    transport.subscribe((event) => events.push(event));

    await expect(transport.connect()).rejects.toThrow(/Trainer control permission required/);

    expect(mock.disconnectSpy).toHaveBeenCalledTimes(1);
    expect(mock.device.gatt?.connected).toBe(false);
    expect(mock.charListeners.get(FTMS_CONTROL_POINT_UUID)?.size ?? 0).toBe(0);
    expect(mock.charListeners.get(FTMS_INDOOR_BIKE_DATA_UUID)?.size ?? 0).toBe(0);
    expect(mock.charListeners.get(FTMS_STATUS_UUID)?.size ?? 0).toBe(0);
    expect(mock.deviceListeners.size).toBe(0);
    expect(events).toEqual([]);
  });

  it('releases load on disconnect, propagates trainer command rejections, and emits reconnect-failed after 4 drops', async () => {
    let rejectNextPower = false;
    const mock = createMockFtmsDevice({
      id: 'safety-trainer',
      name: 'Safety Trainer',
      targetFeatures: (1 << 3) | (1 << 13),
      onControlWrite(bytes, emitChar) {
        const opcode = bytes[0] ?? 0;
        const result =
          rejectNextPower && opcode === FTMS_OPCODE.setTargetPower
            ? FTMS_RESULT.operationFailed
            : FTMS_RESULT.success;
        if (rejectNextPower && opcode === FTMS_OPCODE.setTargetPower) rejectNextPower = false;
        queueMicrotask(() => {
          emitChar(FTMS_CONTROL_POINT_UUID, new Uint8Array([0x80, opcode, result]));
        });
      },
    });

    const transport = new WebBluetoothTrainerTransport(() => mock.bluetooth, 250, [5, 5, 5, 5]);
    const events: TrainerTransportEvent[] = [];
    transport.subscribe((event) => events.push(event));

    await transport.connect();

    // Command rejection throws and does NOT cache the failed target signature
    rejectNextPower = true;
    await expect(transport.setTargetPower(210)).rejects.toThrow(/Trainer rejected the command/);
    await transport.setTargetPower(210);
    expect(mock.writes.filter((w) => w[0] === 0x05 && w[1] === 210)).toHaveLength(2);

    // disconnect() sends releaseLoad (0x11 0% grade) BEFORE closing GATT
    mock.log.length = 0;
    await transport.disconnect();
    const releaseIdx = mock.log.indexOf('write:0x2ad9:17,0,0,0,0,40,51');
    const disconnectIdx = mock.log.indexOf('gatt:disconnect');
    expect(releaseIdx).toBeGreaterThanOrEqual(0);
    expect(disconnectIdx).toBeGreaterThan(releaseIdx);

    // Unexpected BLE drop triggers scheduleReconnect(0) and emits reconnect-failed after 4 failed attempts
    events.length = 0;
    await transport.connect();
    mock.device.gatt!.connect = async () => {
      throw new Error('Trainer still powered off');
    };
    mock.device.gatt!.connected = false;
    for (const cb of [...mock.deviceListeners]) cb(new Event('gattserverdisconnected'));

    await vi.waitFor(() => {
      expect(events.some((e) => e.type === 'reconnect-failed')).toBe(true);
    });
    expect(events.filter((e) => e.type === 'reconnecting').map((e) => e.attempt)).toEqual([
      1, 2, 3, 4,
    ]);
    const failedEvent = events.find((e) => e.type === 'reconnect-failed');
    expect(failedEvent).toMatchObject({ type: 'reconnect-failed', attempts: 4 });
    expect(mock.deviceListeners.size).toBe(0);
  });

  it('honors powerTargetSupported and releases load safely instead of sending unsupported 0x05', async () => {
    // Simulation-only trainer (bit 13 only, no bit 3 power target)
    const simOnly = createMockFtmsDevice({
      id: 'sim-only-trainer',
      name: 'Simulation-Only Trainer',
      targetFeatures: 1 << 13,
    });
    const simTransport = new WebBluetoothTrainerTransport(() => simOnly.bluetooth);
    const simInfo = await simTransport.connect();
    expect(simInfo.powerTargetSupported).toBe(false);
    expect(simInfo.simulationSupported).toBe(true);

    simOnly.writes.length = 0;
    await simTransport.setSimulationGrade(6);
    await simTransport.setTargetPower(150);
    expect(simOnly.writes.some((w) => w[0] === 0x05)).toBe(false);
    expect(simOnly.writes).toEqual([
      [0x11, 0x00, 0x00, 88, 2, 40, 51],
      [0x11, 0x00, 0x00, 0x00, 0x00, 40, 51],
    ]);
    await simTransport.disconnect();

    // Resistance-only trainer (bit 2 only, no bit 3 power target, no bit 13 simulation)
    const resOnly = createMockFtmsDevice({
      id: 'res-only-trainer',
      name: 'Resistance-Only Trainer',
      targetFeatures: 1 << 2,
      resistanceRange: [0, 100, 0.5],
    });
    const resTransport = new WebBluetoothTrainerTransport(() => resOnly.bluetooth);
    const resInfo = await resTransport.connect();
    expect(resInfo.powerTargetSupported).toBe(false);
    expect(resInfo.simulationSupported).toBe(false);

    resOnly.writes.length = 0;
    await resTransport.setSimulationGrade(5);
    await resTransport.setTargetPower(150);
    expect(resOnly.writes.some((w) => w[0] === 0x05)).toBe(false);
    expect(resOnly.writes).toEqual([
      [0x04, 0xf4, 0x01],
      [0x04, 0x00, 0x00],
    ]);
    await resTransport.disconnect();
  });

  it('isolates cancelled reconnect attempts so a late settle cannot disrupt a replacement session', async () => {
    const trainerA = createMockFtmsDevice({
      id: 'trainer-a',
      name: 'Trainer A',
      targetFeatures: (1 << 3) | (1 << 13),
    });
    const trainerB = createMockFtmsDevice({
      id: 'trainer-b',
      name: 'Trainer B',
      targetFeatures: (1 << 3) | (1 << 13),
    });
    const queueDevices = [trainerA.device, trainerB.device];
    const bluetooth: BluetoothLike = {
      async requestDevice() {
        const next = queueDevices.shift();
        if (!next) throw new Error('No more devices');
        return next;
      },
    };

    const transport = new WebBluetoothTrainerTransport(() => bluetooth, 250, [5, 5, 5, 5]);
    const events: TrainerTransportEvent[] = [];
    transport.subscribe((event) => events.push(event));

    // Pair Trainer A and stall its upcoming reconnect inside gatt.connect()
    await transport.connect();
    let reconnectStarted = false;
    const reconnectResolvers: Array<() => void> = [];
    trainerA.device.gatt!.connect = () => {
      reconnectStarted = true;
      return new Promise((resolve) => {
        reconnectResolvers.push(() => {
          trainerA.device.gatt!.connected = true;
          resolve(trainerA.device.gatt!);
        });
      });
    };

    // Drop Trainer A so auto-reconnect starts awaiting gatt.connect()
    trainerA.device.gatt!.connected = false;
    for (const cb of [...trainerA.deviceListeners]) cb(new Event('gattserverdisconnected'));
    await vi.waitFor(() => {
      expect(reconnectStarted).toBe(true);
    });

    // User cancels via Disconnect and pairs Trainer B before Trainer A's reconnect resolves
    await transport.disconnect();
    const infoB = await transport.connect();
    expect(infoB.id).toBe('trainer-b');
    trainerA.writes.length = 0;
    trainerB.writes.length = 0;

    await transport.setTargetPower(180);
    expect(trainerB.writes).toEqual([[0x05, 180, 0]]);

    // Now Trainer A's stale gatt.connect() finally resolves
    reconnectResolvers.shift()?.();
    await vi.waitFor(() => {
      expect(trainerA.device.gatt?.connected).toBe(false);
    });

    // Trainer B must stay healthy, connected, and controllable
    expect(trainerB.device.gatt?.connected).toBe(true);
    expect(trainerA.writes).toEqual([]);
    expect(trainerA.charListeners.get(FTMS_CONTROL_POINT_UUID)?.size ?? 0).toBe(0);
    expect(events.some((e) => e.type === 'reconnected')).toBe(false);

    await transport.setTargetPower(220);
    expect(await transport.releaseLoad()).toBe(true);
    expect(trainerB.writes).toEqual([
      [0x05, 180, 0],
      [0x05, 220, 0],
      [0x11, 0x00, 0x00, 0x00, 0x00, 40, 51],
    ]);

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
      expect(missingFtp.issues[0]?.link?.href).toBe('/settings?tab=profile');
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

  it('enforces repeat limits, 2,000-segment ceiling, and minimum 1-second timed step duration', () => {
    const basicStep = {
      kind: 'work' as const,
      durationSeconds: 30,
      distanceMeters: null,
      notes: '',
      target: { kind: 'powerWatts' as const, min: 200, max: 200 },
    };

    const tooManyRepeats = buildTrainerPlan(
      makeCyclingWorkout([{ kind: 'repeat', times: 101, steps: [basicStep] }]),
      null,
    );
    expect(tooManyRepeats.ok).toBe(false);
    if (!tooManyRepeats.ok) {
      expect(tooManyRepeats.issues.some((issue) => issue.path === 'steps.0.times')).toBe(true);
    }

    const tooManyChildren = buildTrainerPlan(
      makeCyclingWorkout([
        { kind: 'repeat', times: 2, steps: Array.from({ length: 51 }, () => basicStep) },
      ]),
      null,
    );
    expect(tooManyChildren.ok).toBe(false);
    if (!tooManyChildren.ok) {
      expect(tooManyChildren.issues.some((issue) => issue.path === 'steps.0.steps')).toBe(true);
    }

    const tooManySegments = buildTrainerPlan(
      makeCyclingWorkout([
        { kind: 'repeat', times: 50, steps: Array.from({ length: 41 }, () => basicStep) },
      ]),
      null,
    );
    expect(tooManySegments.ok).toBe(false);
    if (!tooManySegments.ok) {
      expect(tooManySegments.issues.some((issue) => /2000-segment/.test(issue.message))).toBe(true);
    }

    const subSecondStep = buildTrainerPlan(
      makeCyclingWorkout([{ ...basicStep, durationSeconds: 0.4 }]),
      null,
    );
    expect(subSecondStep.ok).toBe(false);
    if (!subSecondStep.ok) {
      expect(subSecondStep.issues.some((issue) => issue.path === 'steps.0.durationSeconds')).toBe(
        true,
      );
    }

    // Open-ended (lap-button or distance-only) power ramps must be rejected rather than running in 1 s
    const lapRamp = buildTrainerPlan(
      makeCyclingWorkout([
        {
          kind: 'warmup',
          durationSeconds: null,
          distanceMeters: null,
          endsOnLapButton: true,
          notes: '',
          target: { kind: 'powerRampPercentFtp', startPercent: 50, endPercent: 150 },
        },
      ]),
      300,
    );
    expect(lapRamp.ok).toBe(false);
    if (!lapRamp.ok) {
      expect(
        lapRamp.issues.some(
          (issue) =>
            issue.path === 'steps.0.durationSeconds' &&
            /power ramps require a timed duration/i.test(issue.message),
        ),
      ).toBe(true);
    }

    const distanceRamp = buildTrainerPlan(
      makeCyclingWorkout([
        {
          kind: 'work',
          durationSeconds: null,
          distanceMeters: 5000,
          notes: '',
          target: { kind: 'powerRampPercentFtp', startPercent: 60, endPercent: 110 },
        },
      ]),
      300,
    );
    expect(distanceRamp.ok).toBe(false);
    if (!distanceRamp.ok) {
      expect(distanceRamp.issues.some((issue) => issue.path === 'steps.0.durationSeconds')).toBe(
        true,
      );
    }
  });
});

describe('Trainer session engine (engine.ts)', () => {
  it('holds the initial ramp and countdown until the first positive sample, including on restart', () => {
    const built = buildTrainerPlan(
      makeCyclingWorkout([
        {
          kind: 'warmup',
          durationSeconds: 61,
          distanceMeters: null,
          notes: '',
          target: { kind: 'powerRampPercentFtp', startPercent: 50, endPercent: 100 },
        },
      ]),
      280,
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const waiting = startSession(createSessionState(built.plan), 1000, 'onPower');
    expect(waiting.status).toBe('waitingForPower');
    expect(resolveActiveCommand(waiting)).toEqual({ mode: 'erg', watts: 140 });
    expect(tickSession(waiting, 120000)).toEqual({ state: waiting, cues: [] });
    for (const watts of [null, 0, -1]) {
      expect(tickFromTelemetry(waiting, 120000, watts)).toEqual({ state: waiting, cues: [] });
    }

    const start = tickFromTelemetry(waiting, 121000, 1);
    expect(start.cues).toEqual([]);
    expect(start.state).toMatchObject({
      status: 'running',
      totalElapsedMs: 0,
      segmentElapsedMs: 0,
      lastTickMs: 121000,
    });
    const coasting = tickFromTelemetry(start.state, 151000, 0).state;
    expect(coasting.totalElapsedMs).toBe(30000);
    expect(resolveActiveCommand(coasting)).toEqual({ mode: 'erg', watts: 210 });
    expect(tickSession(coasting, 179000).cues).toEqual(['3']);
    const finished = tickSession(coasting, 182000).state;
    expect(finished.status).toBe('completed');
    expect(startSession(finished, 190000, 'onPower')).toEqual(waiting);
  });

  it('cancels the power wait on pause or reset and waits again on every connected resume', () => {
    const idle = createSessionState(createQuickErgPlan(160, 'erg'));
    const waiting = startSession(idle, 0, 'onPower');
    const paused = pauseSession(waiting, 5000);
    expect(paused.status).toBe('paused');
    expect(resolveActiveCommand(paused)).toBeNull();
    expect(tickFromTelemetry(paused, 6000, 100).state).toBe(paused);
    expect(tickFromTelemetry(resetSession(waiting), 6000, 100).state).toEqual(idle);
    const resumed = startSession(paused, 7000, 'onPower');
    expect(resumed).toEqual(waiting);
    const riding = tickFromTelemetry(resumed, 8000, 100).state;
    const stopped = pauseSession(riding, 9000);
    const afterBreak = startSession(stopped, 15000, 'onPower');
    expect(afterBreak).toMatchObject({
      status: 'waitingForPower',
      totalElapsedMs: 1000,
      segmentElapsedMs: 1000,
      lastTickMs: null,
    });
    expect(resolveActiveCommand(afterBreak)).toEqual(resolveActiveCommand(riding));
    expect(tickSession(afterBreak, 16000)).toEqual({ state: afterBreak, cues: [] });
    for (const watts of [null, 0, -1]) {
      expect(tickFromTelemetry(afterBreak, 17000, watts)).toEqual({ state: afterBreak, cues: [] });
    }
    const moving = tickFromTelemetry(afterBreak, 18000, 1);
    expect(moving.state.lastTickMs).toBe(18000);
    expect(tickSession(moving.state, 19000).state.totalElapsedMs).toBe(2000);

    // A manual timer has no power source to wait for.
    const manual = startSession(stopped, 15000);
    expect(tickSession(manual, 16000).state.totalElapsedMs).toBe(2000);
  });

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

  it('handles setBailout, setBandUseErg, and all selectResistanceMode branches cleanly', () => {
    const workout = makeCyclingWorkout([
      {
        kind: 'work',
        durationSeconds: 60,
        distanceMeters: null,
        notes: '',
        target: { kind: 'powerWatts', min: 220, max: 220 },
      },
      {
        kind: 'work',
        durationSeconds: 60,
        distanceMeters: null,
        notes: '',
        target: { kind: 'powerWatts', min: 180, max: 220 },
      },
      {
        kind: 'recovery',
        durationSeconds: 60,
        distanceMeters: null,
        notes: '',
        target: { kind: 'heartRateBpm', min: 120, max: 135 },
      },
    ]);
    const built = buildTrainerPlan(workout, null);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    // Fixed ERG segment: setBailout & selectResistanceMode toggle bailoutToSlope
    let state = startSession(createSessionState(built.plan), 0);
    state = setBailout(state, true);
    expect(state.bailoutToSlope).toBe(true);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'slope', gradePercent: 0.5 });
    state = setBailout(state, false);
    expect(state.bailoutToSlope).toBe(false);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'erg', watts: 220 });

    state = selectResistanceMode(state, 'slope');
    expect(state.bailoutToSlope).toBe(true);
    state = selectResistanceMode(state, 'erg');
    expect(state.bailoutToSlope).toBe(false);

    // Band segment: setBandUseErg & selectResistanceMode switch bandUseErg and clear bailout
    state = jumpToSegment(state, 1, 1000);
    state = setBailout(state, true);
    state = setBandUseErg(state, false);
    expect(state.bandUseErg).toBe(false);
    expect(state.bailoutToSlope).toBe(true);
    state = setBandUseErg(state, true);
    expect(state.bandUseErg).toBe(true);
    expect(state.bailoutToSlope).toBe(false);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'erg', watts: 200 });

    state = selectResistanceMode(state, 'slope');
    expect(state.bandUseErg).toBe(false);
    expect(state.bailoutToSlope).toBe(false);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'slope', gradePercent: 0.5 });
    state = selectResistanceMode(state, 'erg');
    expect(state.bandUseErg).toBe(true);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'erg', watts: 200 });

    // Free-ride segment: selecting ERG is a no-op (remains slope)
    state = jumpToSegment(state, 2, 2000);
    const beforeFree = state;
    expect(selectResistanceMode(state, 'erg')).toBe(beforeFree);
    expect(resolveActiveCommand(state)).toEqual({ mode: 'slope', gradePercent: 0.5 });

    // Quick session: selectResistanceMode switches quickMode cleanly
    let quick = startSession(
      createSessionState(createQuickErgPlan(160, 'erg'), { quickWatts: 160 }),
      0,
    );
    quick = selectResistanceMode(quick, 'slope');
    expect(quick.quickMode).toBe('slope');
    expect(resolveActiveCommand(quick)).toEqual({ mode: 'slope', gradePercent: 0.5 });
    quick = selectResistanceMode(quick, 'erg');
    expect(quick.quickMode).toBe('erg');
    expect(resolveActiveCommand(quick)).toEqual({ mode: 'erg', watts: 160 });
  });
});
