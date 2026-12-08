import {
  CPS_MEASUREMENT_UUID,
  CPS_SERVICE_UUID,
  FTMS_CONTROL_POINT_UUID,
  FTMS_FEATURE_UUID,
  FTMS_INDOOR_BIKE_DATA_UUID,
  FTMS_OPCODE,
  FTMS_SERVICE_UUID,
  FTMS_STATUS_UUID,
  FTMS_SUPPORTED_POWER_RANGE_UUID,
  FTMS_SUPPORTED_RESISTANCE_RANGE_UUID,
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
  type ControlPointResponse,
  type FitnessMachineFeatures,
  type SupportedPowerRange,
  type SupportedResistanceRange,
} from './ftms';

/** Minimal Web Bluetooth surface needed by FTMS control (avoids external @types dependency). */
export interface BluetoothCharacteristicLike {
  value?: DataView | null;
  readValue(): Promise<DataView>;
  startNotifications(): Promise<BluetoothCharacteristicLike>;
  stopNotifications?(): Promise<BluetoothCharacteristicLike>;
  writeValueWithResponse?(value: Uint8Array): Promise<void>;
  writeValue?(value: Uint8Array): Promise<void>;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface BluetoothServiceLike {
  getCharacteristic(uuid: number | string): Promise<BluetoothCharacteristicLike>;
}

export interface BluetoothGATTServerLike {
  connected: boolean;
  connect(): Promise<BluetoothGATTServerLike>;
  disconnect(): void;
  getPrimaryService(uuid: number | string): Promise<BluetoothServiceLike>;
}

export interface BluetoothDeviceLike {
  id: string;
  name?: string | null;
  gatt?: BluetoothGATTServerLike;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface BluetoothLike {
  requestDevice(options: {
    filters: Array<{ services: Array<number | string> }>;
    optionalServices?: Array<number | string>;
  }): Promise<BluetoothDeviceLike>;
}

export type TrainerDeviceInfo = {
  id: string;
  name: string;
  features: FitnessMachineFeatures | null;
  powerRange: SupportedPowerRange;
  resistanceRange: SupportedResistanceRange | null;
  powerTargetSupported: boolean;
  simulationSupported: boolean;
};

export type TrainerTelemetry = {
  powerWatts: number | null;
  cadenceRpm: number | null;
  speedKph: number | null;
  heartRateBpm: number | null;
  timestampMs: number;
};

export type TrainerTransportEvent =
  | { type: 'connected'; device: TrainerDeviceInfo }
  | { type: 'reconnecting'; attempt: number; maxAttempts: number }
  | { type: 'reconnected'; device: TrainerDeviceInfo }
  | { type: 'reconnect-failed'; attempts: number; reason: string }
  | { type: 'disconnected'; intentional: boolean; reason?: string }
  | { type: 'telemetry'; data: TrainerTelemetry }
  | { type: 'control-lost' }
  | { type: 'error'; message: string };

export interface TrainerTransport {
  connect(): Promise<TrainerDeviceInfo>;
  disconnect(): Promise<void>;
  reclaimControl(): Promise<void>;
  setTargetPower(watts: number): Promise<void>;
  setSimulationGrade(gradePercent: number): Promise<void>;
  /** Returns true only when a load-release command was written and acknowledged by the trainer. */
  releaseLoad(): Promise<boolean>;
  subscribe(listener: (event: TrainerTransportEvent) => void): () => void;
}

const DEFAULT_POWER_RANGE: SupportedPowerRange = {
  minWatts: 0,
  maxWatts: 2000,
  incrementWatts: 1,
};

const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000] as const;
const DEFAULT_WRITE_TIMEOUT_MS = 2500;

export function getNavigatorBluetooth(
  nav: unknown = typeof navigator === 'undefined' ? undefined : navigator,
): BluetoothLike | null {
  if (!nav || typeof nav !== 'object') return null;
  const candidate = (nav as { bluetooth?: unknown }).bluetooth;
  if (!candidate || typeof candidate !== 'object') return null;
  if (typeof (candidate as { requestDevice?: unknown }).requestDevice !== 'function') return null;
  return candidate as BluetoothLike;
}

export function isWebBluetoothSupported(
  nav: unknown = typeof navigator === 'undefined' ? undefined : navigator,
): boolean {
  return getNavigatorBluetooth(nav) !== null;
}

export type QueueEnqueueResult = 'executed' | 'superseded';

export class GattWriteTimeoutError extends Error {
  constructor(message = 'Trainer did not acknowledge the Bluetooth command in time.') {
    super(message);
    this.name = 'GattWriteTimeoutError';
  }
}

type QueueItem = {
  coalesceKey?: string;
  run: () => Promise<void>;
  resolve: (result: QueueEnqueueResult) => void;
  reject: (err: unknown) => void;
};

/**
 * Single-flight GATT write serializer with optional latest-wins coalescing for
 * rapid target updates (e.g. repeated +5% bias taps or 1 Hz ramp ticks).
 */
export class GattWriteQueue {
  private readonly items: QueueItem[] = [];
  private active = false;
  private disposed = false;

  constructor(
    private readonly timeoutMs: number = DEFAULT_WRITE_TIMEOUT_MS,
    private readonly onTimeout?: (error: GattWriteTimeoutError) => void,
  ) {}

  enqueue(run: () => Promise<void>, coalesceKey?: string): Promise<QueueEnqueueResult> {
    if (this.disposed) {
      return Promise.reject(new Error('Trainer connection closed.'));
    }
    if (coalesceKey) {
      // Replace any waiting item sharing the same coalesce key so stale targets are skipped.
      for (let i = this.items.length - 1; i >= 0; i--) {
        const existing = this.items[i];
        if (existing?.coalesceKey === coalesceKey) {
          this.items.splice(i, 1);
          existing.resolve('superseded');
        }
      }
    }
    return new Promise<QueueEnqueueResult>((resolve, reject) => {
      this.items.push({ coalesceKey, run, resolve, reject });
      if (!this.active) {
        void this.drain();
      }
    });
  }

  clear(reason = 'Trainer write cancelled.'): void {
    const pending = this.items.splice(0, this.items.length);
    for (const item of pending) {
      item.reject(new Error(reason));
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clear('Trainer connection closed.');
  }

  private async drain(): Promise<void> {
    this.active = true;
    try {
      while (this.items.length > 0 && !this.disposed) {
        const item = this.items.shift();
        if (!item) continue;
        try {
          await this.runWithTimeout(item.run);
          item.resolve('executed');
        } catch (err) {
          if (err instanceof GattWriteTimeoutError) {
            // Stop draining immediately so a timed-out BLE operation cannot overlap with the next write.
            this.disposed = true;
            const remaining = this.items.splice(0, this.items.length);
            item.reject(err);
            for (const pending of remaining) {
              pending.reject(err);
            }
            this.onTimeout?.(err);
            return;
          }
          item.reject(err);
        }
      }
    } finally {
      this.active = false;
    }
  }

  private async runWithTimeout(run: () => Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const operation = run();
    // Prevent unhandled rejection if the timed-out operation settles after queue invalidation.
    operation.catch(() => {});
    try {
      await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new GattWriteTimeoutError());
          }, this.timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}

async function writeCharacteristic(
  characteristic: BluetoothCharacteristicLike,
  payload: Uint8Array,
): Promise<void> {
  if (typeof characteristic.writeValueWithResponse === 'function') {
    await characteristic.writeValueWithResponse(payload);
    return;
  }
  if (typeof characteristic.writeValue === 'function') {
    await characteristic.writeValue(payload);
    return;
  }
  throw new Error('Bluetooth characteristic does not support writing.');
}

function eventDataView(event: Event): DataView | null {
  const target = event.target as { value?: DataView | null } | null;
  return target?.value ?? null;
}

type PendingControlResponse = {
  resolve: (response: ControlPointResponse) => void;
  reject: (err: Error) => void;
};

export class WebBluetoothTrainerTransport implements TrainerTransport {
  private readonly listeners = new Set<(event: TrainerTransportEvent) => void>();
  private queue: GattWriteQueue;
  private device: BluetoothDeviceLike | null = null;
  private deviceInfo: TrainerDeviceInfo | null = null;
  private controlPoint: BluetoothCharacteristicLike | null = null;
  private activeCleanups: Array<() => void> = [];

  private connectionGen = 0;
  private intentionalDisconnect = false;
  private disconnectPromise: Promise<void> | null = null;
  private sessionEstablished = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingResponses = new Map<number, PendingControlResponse>();
  private appliedTargetSignature: string | null = null;
  private pendingTargetSignature: string | null = null;
  private targetToken = 0;
  private pausedByRelease = false;

  private ftmsSawPower = false;
  private ftmsSawCadence = false;
  private lastCrankSample: { revolutions: number; eventTime1024: number } | null = null;
  private latestTelemetry: TrainerTelemetry = {
    powerWatts: null,
    cadenceRpm: null,
    speedKph: null,
    heartRateBpm: null,
    timestampMs: 0,
  };

  private readonly handleControlPointEvent = (event: Event) => {
    const view = eventDataView(event);
    if (!view) return;
    const response = parseControlPointResponse(view);
    if (!response) return;
    const pending = this.pendingResponses.get(response.requestOpcode);
    if (pending) {
      this.pendingResponses.delete(response.requestOpcode);
      pending.resolve(response);
    }
  };

  private readonly handleIndoorBikeDataEvent = (event: Event) => {
    const view = eventDataView(event);
    if (!view) return;
    const parsed = parseIndoorBikeData(view);
    if (!parsed) return;
    if (parsed.powerWatts !== null) this.ftmsSawPower = true;
    if (parsed.cadenceRpm !== null) this.ftmsSawCadence = true;
    this.latestTelemetry = {
      powerWatts: parsed.powerWatts ?? this.latestTelemetry.powerWatts,
      cadenceRpm: parsed.cadenceRpm ?? this.latestTelemetry.cadenceRpm,
      speedKph: parsed.speedKph ?? this.latestTelemetry.speedKph,
      heartRateBpm: parsed.heartRateBpm ?? this.latestTelemetry.heartRateBpm,
      timestampMs: Date.now(),
    };
    this.emit({ type: 'telemetry', data: { ...this.latestTelemetry } });
  };

  private readonly handleStatusEvent = (event: Event) => {
    const view = eventDataView(event);
    if (!view) return;
    const status = parseFitnessMachineStatus(view);
    if (status?.kind === 'started-by-user') {
      this.pausedByRelease = false;
    } else if (status?.kind === 'control-lost') {
      this.resetTargetState();
      this.emit({ type: 'control-lost' });
    }
  };

  private readonly handleCpsEvent = (event: Event) => {
    const view = eventDataView(event);
    if (!view) return;
    const parsed = parseCyclingPowerMeasurement(view);
    if (!parsed) return;
    let derivedCadence: number | null = null;
    if (parsed.crankRevolutions !== null && parsed.lastCrankEventTime1024 !== null) {
      const next = {
        revolutions: parsed.crankRevolutions,
        eventTime1024: parsed.lastCrankEventTime1024,
      };
      if (this.lastCrankSample) {
        derivedCadence = computeCrankCadenceRpm(this.lastCrankSample, next);
      }
      this.lastCrankSample = next;
    }
    if (this.ftmsSawPower && this.ftmsSawCadence) return;
    this.latestTelemetry = {
      powerWatts: this.ftmsSawPower ? this.latestTelemetry.powerWatts : parsed.powerWatts,
      cadenceRpm: this.ftmsSawCadence
        ? this.latestTelemetry.cadenceRpm
        : (derivedCadence ?? this.latestTelemetry.cadenceRpm),
      speedKph: this.latestTelemetry.speedKph,
      heartRateBpm: this.latestTelemetry.heartRateBpm,
      timestampMs: Date.now(),
    };
    this.emit({ type: 'telemetry', data: { ...this.latestTelemetry } });
  };

  private readonly handleDisconnectedEvent = () => {
    if (!this.sessionEstablished) return;
    this.connectionGen += 1;
    this.sessionEstablished = false;
    this.queue.dispose();
    this.detachCharacteristics();
    this.resetTargetState();
    this.resetTelemetryState();
    const intentional = this.intentionalDisconnect;
    this.emit({
      type: 'disconnected',
      intentional,
      reason: intentional ? undefined : 'Bluetooth connection to the trainer dropped.',
    });
    if (!intentional && this.device) {
      this.scheduleReconnect(0);
    }
  };

  constructor(
    private readonly getBluetooth: () => BluetoothLike | null = () => getNavigatorBluetooth(),
    private readonly writeTimeoutMs: number = DEFAULT_WRITE_TIMEOUT_MS,
    private readonly reconnectDelaysMs: readonly number[] = RECONNECT_DELAYS_MS,
  ) {
    this.queue = this.createQueue();
  }

  subscribe(listener: (event: TrainerTransportEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async connect(): Promise<TrainerDeviceInfo> {
    const bluetooth = this.getBluetooth();
    if (!bluetooth) {
      throw new Error('Web Bluetooth is not available in this browser.');
    }
    const gen = ++this.connectionGen;
    this.clearReconnectTimer();
    this.intentionalDisconnect = false;
    this.sessionEstablished = false;
    this.queue.dispose();
    this.detachCharacteristics();
    this.resetTargetState();
    const sessionQueue = this.createQueue();
    this.queue = sessionQueue;

    const device = await bluetooth.requestDevice({
      filters: [{ services: [FTMS_SERVICE_UUID] }],
      optionalServices: [CPS_SERVICE_UUID],
    });

    if (this.connectionGen !== gen || this.intentionalDisconnect) {
      throw new Error('Trainer connection cancelled.');
    }

    if (this.device && this.device !== device) {
      this.device.removeEventListener('gattserverdisconnected', this.handleDisconnectedEvent);
      if (this.device.gatt?.connected) {
        this.device.gatt.disconnect();
      }
    }

    this.device = device;
    try {
      const info = await this.openGattSession(device, gen, sessionQueue);
      if (this.connectionGen !== gen || this.intentionalDisconnect || this.device !== device) {
        throw new Error('Trainer connection cancelled.');
      }
      device.removeEventListener('gattserverdisconnected', this.handleDisconnectedEvent);
      device.addEventListener('gattserverdisconnected', this.handleDisconnectedEvent);
      this.sessionEstablished = true;
      this.emit({ type: 'connected', device: info });
      return info;
    } catch (err) {
      if (this.connectionGen === gen) {
        device.removeEventListener('gattserverdisconnected', this.handleDisconnectedEvent);
        if (this.device === device) {
          this.device = null;
        }
        this.sessionEstablished = false;
      }
      throw err;
    }
  }

  async disconnect(): Promise<void> {
    if (this.disconnectPromise) {
      return this.disconnectPromise;
    }
    this.clearReconnectTimer();
    this.intentionalDisconnect = true;
    const startGen = this.connectionGen;
    const runDisconnect = async () => {
      if (this.sessionEstablished && this.controlPoint && this.device?.gatt?.connected) {
        try {
          await this.enqueueTargetWrite(null, () => this.writeReleaseLoad(), {
            allowDuringDisconnect: true,
          });
        } catch {
          // Best-effort release before closing GATT.
        }
      }
      if (this.connectionGen !== startGen) {
        return;
      }
      this.connectionGen += 1;
      this.sessionEstablished = false;
      this.queue.dispose();
      this.detachCharacteristics();
      if (this.device) {
        this.device.removeEventListener('gattserverdisconnected', this.handleDisconnectedEvent);
        if (this.device.gatt?.connected) {
          this.device.gatt.disconnect();
        }
        this.device = null;
      }
      this.deviceInfo = null;
      this.resetTargetState();
      this.resetTelemetryState();
      this.emit({ type: 'disconnected', intentional: true });
    };
    const pending = runDisconnect().finally(() => {
      if (this.disconnectPromise === pending) {
        this.disconnectPromise = null;
      }
    });
    this.disconnectPromise = pending;
    return pending;
  }

  async reclaimControl(): Promise<void> {
    if (!this.controlPoint || !this.device?.gatt?.connected) {
      throw new Error('Trainer is not connected.');
    }
    this.resetTargetState();
    await this.runHandshake(this.queue, this.connectionGen);
  }

  async setTargetPower(watts: number): Promise<void> {
    const powerSupported = this.deviceInfo?.powerTargetSupported ?? true;
    if (!powerSupported) {
      // Trainer does not advertise FTMS power-target (ERG) control; release any active
      // simulation/resistance load safely rather than sending unsupported opcode 0x05.
      await this.enqueueTargetWrite(null, () => this.writeReleaseLoad());
      return;
    }
    const range = this.deviceInfo?.powerRange ?? DEFAULT_POWER_RANGE;
    const clamped = clampTargetPower(watts, range);
    const sig = `erg:${clamped}`;
    await this.enqueueTargetWrite(sig, async () => {
      await this.writeControlPoint(
        encodeSetTargetPower(clamped, range),
        FTMS_OPCODE.setTargetPower,
      );
    });
  }

  async setSimulationGrade(gradePercent: number): Promise<void> {
    const useSim = this.deviceInfo?.simulationSupported ?? true;
    const useResistance = !useSim && Boolean(this.deviceInfo?.features?.resistanceTargetSupported);
    if (!useSim && !useResistance) {
      // ERG-only trainer: neither simulation nor resistance control is supported, so safely
      // release any active ERG load via Pause rather than sending unsupported opcode 0x04.
      await this.enqueueTargetWrite(null, async () => {
        if (!this.pausedByRelease) {
          await this.writeControlPoint(encodeStopOrPause('pause'), FTMS_OPCODE.stopOrPause);
          this.pausedByRelease = true;
        }
      });
      return;
    }

    const rounded = Math.round(gradePercent * 10) / 10;
    const sig = `slope:${rounded.toFixed(1)}`;
    await this.enqueueTargetWrite(sig, async () => {
      if (useSim) {
        await this.writeControlPoint(
          encodeIndoorBikeSimulation({ gradePercent: rounded }),
          FTMS_OPCODE.setIndoorBikeSimulation,
        );
      } else {
        const level = slopeToResistanceLevel(
          rounded,
          this.deviceInfo?.resistanceRange ?? undefined,
        );
        await this.writeControlPoint(
          encodeSetTargetResistance(level, this.deviceInfo?.resistanceRange ?? undefined),
          FTMS_OPCODE.setTargetResistance,
        );
      }
    });
  }

  async releaseLoad(): Promise<boolean> {
    return this.enqueueTargetWrite(null, () => this.writeReleaseLoad());
  }

  private async writeReleaseLoad(): Promise<void> {
    const useSim = this.deviceInfo?.simulationSupported ?? true;
    if (useSim) {
      await this.writeControlPoint(
        encodeIndoorBikeSimulation({ gradePercent: 0 }),
        FTMS_OPCODE.setIndoorBikeSimulation,
      );
      return;
    }
    if (this.deviceInfo?.features?.resistanceTargetSupported) {
      await this.writeControlPoint(
        encodeSetTargetResistance(0, this.deviceInfo.resistanceRange ?? undefined),
        FTMS_OPCODE.setTargetResistance,
      );
      return;
    }
    await this.writeControlPoint(encodeStopOrPause('pause'), FTMS_OPCODE.stopOrPause);
    this.pausedByRelease = true;
  }

  private createQueue(): GattWriteQueue {
    const queue = new GattWriteQueue(this.writeTimeoutMs, (err) => {
      this.handleQueueTimeout(queue, err);
    });
    return queue;
  }

  private resetTargetState(): void {
    this.appliedTargetSignature = null;
    this.pendingTargetSignature = null;
    this.pausedByRelease = false;
    this.targetToken += 1;
  }

  private resetTelemetryState(): void {
    this.ftmsSawPower = false;
    this.ftmsSawCadence = false;
    this.lastCrankSample = null;
    this.latestTelemetry = {
      powerWatts: null,
      cadenceRpm: null,
      speedKph: null,
      heartRateBpm: null,
      timestampMs: 0,
    };
  }

  private handleQueueTimeout(timedOutQueue: GattWriteQueue, error: GattWriteTimeoutError): void {
    if (this.queue !== timedOutQueue || !this.sessionEstablished || this.intentionalDisconnect) {
      return;
    }
    this.connectionGen += 1;
    this.sessionEstablished = false;
    this.detachCharacteristics(error.message);
    this.deviceInfo = null;
    this.resetTargetState();
    this.resetTelemetryState();
    if (this.device?.gatt?.connected) {
      try {
        this.device.gatt.disconnect();
      } catch {
        // Best-effort close of unresponsive GATT session.
      }
    }
    this.emit({
      type: 'disconnected',
      intentional: false,
      reason: error.message,
    });
    if (this.device) {
      this.scheduleReconnect(0);
    }
  }

  private cleanupStaleAttempt(
    device: BluetoothDeviceLike,
    gen: number,
    sessionQueue: GattWriteQueue,
    localCleanups: Array<() => void>,
  ): void {
    sessionQueue.dispose();
    for (const cleanup of localCleanups.splice(0, localCleanups.length)) {
      cleanup();
    }
    if (this.connectionGen === gen) {
      this.detachCharacteristics();
      this.deviceInfo = null;
      this.resetTargetState();
      this.resetTelemetryState();
    }
    // Close GATT on the abandoned device unless a newer attempt owns that same device instance.
    if (device.gatt?.connected && (this.connectionGen === gen || this.device !== device)) {
      try {
        device.gatt.disconnect();
      } catch {
        // Best-effort close of partially opened or stale GATT session.
      }
    }
  }

  private async openGattSession(
    device: BluetoothDeviceLike,
    gen: number,
    sessionQueue: GattWriteQueue,
  ): Promise<TrainerDeviceInfo> {
    if (!device.gatt) {
      throw new Error('Selected Bluetooth device does not expose a GATT server.');
    }
    const localCleanups: Array<() => void> = [];
    const assertActive = () => {
      if (this.connectionGen !== gen || this.intentionalDisconnect || this.device !== device) {
        throw new Error('Trainer connection cancelled.');
      }
    };
    const subscribeCharacteristic = async (
      characteristic: BluetoothCharacteristicLike,
      handler: (event: Event) => void,
    ): Promise<void> => {
      const guardedHandler = (event: Event) => {
        if (this.connectionGen !== gen) return;
        handler(event);
      };
      const remove = () => {
        characteristic.removeEventListener('characteristicvaluechanged', guardedHandler);
      };
      characteristic.addEventListener('characteristicvaluechanged', guardedHandler);
      localCleanups.push(remove);
      try {
        await characteristic.startNotifications();
      } catch (err) {
        remove();
        const idx = localCleanups.lastIndexOf(remove);
        if (idx !== -1) localCleanups.splice(idx, 1);
        throw err;
      }
      assertActive();
    };

    try {
      const server = await device.gatt.connect();
      assertActive();
      const ftms = await server.getPrimaryService(FTMS_SERVICE_UUID);
      assertActive();

      const features = await this.readOptionalCharacteristic(
        ftms,
        FTMS_FEATURE_UUID,
        parseFitnessMachineFeature,
      );
      assertActive();
      const powerRange =
        (await this.readOptionalCharacteristic(
          ftms,
          FTMS_SUPPORTED_POWER_RANGE_UUID,
          parseSupportedPowerRange,
        )) ?? DEFAULT_POWER_RANGE;
      assertActive();
      const resistanceRange = await this.readOptionalCharacteristic(
        ftms,
        FTMS_SUPPORTED_RESISTANCE_RANGE_UUID,
        parseSupportedResistanceRange,
      );
      assertActive();

      this.resetTelemetryState();
      this.resetTargetState();

      // Subscribe to Indoor Bike Data (0x2AD2)
      try {
        const bikeData = await ftms.getCharacteristic(FTMS_INDOOR_BIKE_DATA_UUID);
        assertActive();
        await subscribeCharacteristic(bikeData, this.handleIndoorBikeDataEvent);
      } catch (err) {
        if (this.connectionGen !== gen || this.intentionalDisconnect || this.device !== device) {
          throw err;
        }
      }

      // Subscribe to Fitness Machine Status (0x2ADA)
      try {
        const status = await ftms.getCharacteristic(FTMS_STATUS_UUID);
        assertActive();
        await subscribeCharacteristic(status, this.handleStatusEvent);
      } catch (err) {
        if (this.connectionGen !== gen || this.intentionalDisconnect || this.device !== device) {
          throw err;
        }
      }

      // Optional Cycling Power Service (0x1818 / 0x2A63) fallback
      try {
        const cps = await server.getPrimaryService(CPS_SERVICE_UUID);
        assertActive();
        const measurement = await cps.getCharacteristic(CPS_MEASUREMENT_UUID);
        assertActive();
        await subscribeCharacteristic(measurement, this.handleCpsEvent);
      } catch (err) {
        if (this.connectionGen !== gen || this.intentionalDisconnect || this.device !== device) {
          throw err;
        }
      }

      // Control Point (0x2AD9): MUST enable indications BEFORE writing Request Control (0x00).
      const controlPoint = await ftms.getCharacteristic(FTMS_CONTROL_POINT_UUID);
      assertActive();
      await subscribeCharacteristic(controlPoint, this.handleControlPointEvent);

      this.controlPoint = controlPoint;
      await this.runHandshake(sessionQueue, gen);
      assertActive();

      const info: TrainerDeviceInfo = {
        id: device.id,
        name: device.name?.trim() || 'FTMS Smart Trainer',
        features,
        powerRange,
        resistanceRange,
        powerTargetSupported: features ? features.powerTargetSupported : true,
        simulationSupported: features ? features.simulationSupported : true,
      };
      this.activeCleanups = localCleanups;
      this.deviceInfo = info;
      return info;
    } catch (err) {
      this.cleanupStaleAttempt(device, gen, sessionQueue, localCleanups);
      throw err;
    }
  }

  private async runHandshake(
    sessionQueue: GattWriteQueue = this.queue,
    expectedGen: number = this.connectionGen,
  ): Promise<void> {
    await this.enqueueControlWrite(
      encodeRequestControl(),
      FTMS_OPCODE.requestControl,
      sessionQueue,
      expectedGen,
    );
    await this.enqueueControlWrite(
      encodeStartOrResume(),
      FTMS_OPCODE.startOrResume,
      sessionQueue,
      expectedGen,
    );
    if (this.connectionGen === expectedGen) {
      this.pausedByRelease = false;
    }
  }

  private async enqueueTargetWrite(
    sig: string | null,
    writeTarget: () => Promise<void>,
    options: { allowDuringDisconnect?: boolean } = {},
  ): Promise<boolean> {
    if (!this.controlPoint || !this.device?.gatt?.connected) return false;
    if (this.intentionalDisconnect && !options.allowDuringDisconnect) return false;
    const effectiveSig = this.pendingTargetSignature ?? this.appliedTargetSignature;
    if (sig !== null && sig === effectiveSig && !this.pausedByRelease) return false;

    const gen = this.connectionGen;
    const token = ++this.targetToken;
    this.pendingTargetSignature = sig ?? '__release__';
    let executedWrite = false;
    try {
      const outcome = await this.queue.enqueue(async () => {
        if (this.connectionGen !== gen) {
          throw new Error('Trainer connection closed.');
        }
        if (sig !== null && sig === this.appliedTargetSignature && !this.pausedByRelease) {
          return;
        }
        if (sig !== null && this.pausedByRelease) {
          await this.writeControlPoint(encodeStartOrResume(), FTMS_OPCODE.startOrResume, gen);
          this.pausedByRelease = false;
        }
        await writeTarget();
        executedWrite = true;
        this.appliedTargetSignature = sig;
      }, 'target');
      if (outcome === 'executed' && this.targetToken === token) {
        this.pendingTargetSignature = null;
      }
      return outcome === 'executed' && executedWrite;
    } catch (err) {
      if (this.targetToken === token) {
        this.pendingTargetSignature = null;
      }
      throw err;
    }
  }

  private async writeControlPoint(
    payload: Uint8Array,
    opcode: number,
    expectedGen?: number,
  ): Promise<void> {
    if (expectedGen !== undefined && this.connectionGen !== expectedGen) {
      throw new Error('Trainer connection closed.');
    }
    const char = this.controlPoint;
    if (!char || !this.device?.gatt?.connected) {
      throw new Error('Trainer is disconnected.');
    }
    let entry: PendingControlResponse | undefined;
    const responsePromise = new Promise<ControlPointResponse>((resolve, reject) => {
      entry = { resolve, reject };
      this.pendingResponses.set(opcode, entry);
    });
    try {
      await writeCharacteristic(char, payload);
      const response = await responsePromise;
      if (!response.ok) {
        throw new Error(`Trainer rejected command (0x${opcode.toString(16)}): ${response.label}`);
      }
    } finally {
      if (entry && this.pendingResponses.get(opcode) === entry) {
        this.pendingResponses.delete(opcode);
      }
    }
  }

  private async enqueueControlWrite(
    payload: Uint8Array,
    opcode: number,
    sessionQueue: GattWriteQueue = this.queue,
    expectedGen: number = this.connectionGen,
    coalesceKey?: string,
  ): Promise<void> {
    await sessionQueue.enqueue(async () => {
      await this.writeControlPoint(payload, opcode, expectedGen);
    }, coalesceKey);
  }

  private async readOptionalCharacteristic<T>(
    service: BluetoothServiceLike,
    uuid: number,
    parser: (view: DataView) => T | null,
  ): Promise<T | null> {
    try {
      const char = await service.getCharacteristic(uuid);
      const view = await char.readValue();
      return parser(view);
    } catch {
      return null;
    }
  }

  private detachCharacteristics(reason = 'Trainer is disconnected.'): void {
    const pending = [...this.pendingResponses.values()];
    this.pendingResponses.clear();
    for (const entry of pending) {
      entry.reject(new Error(reason));
    }
    const cleanups = this.activeCleanups.splice(0, this.activeCleanups.length);
    for (const cleanup of cleanups) {
      cleanup();
    }
    this.controlPoint = null;
  }

  private scheduleReconnect(attemptIndex: number): void {
    if (this.intentionalDisconnect || !this.device) {
      return;
    }
    if (attemptIndex >= this.reconnectDelaysMs.length) {
      this.connectionGen += 1;
      const failedDevice = this.device;
      failedDevice.removeEventListener('gattserverdisconnected', this.handleDisconnectedEvent);
      if (failedDevice.gatt?.connected) {
        try {
          failedDevice.gatt.disconnect();
        } catch {
          // Best-effort close after exhausting reconnect attempts.
        }
      }
      this.device = null;
      this.deviceInfo = null;
      this.sessionEstablished = false;
      this.queue.dispose();
      this.detachCharacteristics();
      this.resetTargetState();
      const attempts = this.reconnectDelaysMs.length;
      this.emit({
        type: 'reconnect-failed',
        attempts,
        reason: `Could not reconnect to the trainer after ${attempts} attempts. Click Connect trainer to pair again.`,
      });
      return;
    }
    const delayMs = this.reconnectDelaysMs[attemptIndex] ?? 8000;
    this.emit({
      type: 'reconnecting',
      attempt: attemptIndex + 1,
      maxAttempts: this.reconnectDelaysMs.length,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.tryReconnect(attemptIndex);
    }, delayMs);
  }

  private async tryReconnect(attemptIndex: number): Promise<void> {
    if (this.intentionalDisconnect || !this.device) return;
    const targetDevice = this.device;
    const gen = ++this.connectionGen;
    const sessionQueue = this.createQueue();
    this.queue.dispose();
    this.queue = sessionQueue;
    try {
      const info = await this.openGattSession(targetDevice, gen, sessionQueue);
      if (
        this.connectionGen !== gen ||
        this.intentionalDisconnect ||
        this.device !== targetDevice
      ) {
        return;
      }
      this.sessionEstablished = true;
      this.emit({ type: 'reconnected', device: info });
    } catch {
      if (
        this.connectionGen === gen &&
        !this.intentionalDisconnect &&
        this.device === targetDevice
      ) {
        this.scheduleReconnect(attemptIndex + 1);
      }
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private emit(event: TrainerTransportEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

export type RecordedTrainerCommand =
  | { type: 'power'; watts: number }
  | { type: 'slope'; gradePercent: number }
  | { type: 'release' }
  | { type: 'reclaim' };

/** Deterministic in-memory transport for unit testing without Bluetooth hardware. */
export class FakeTrainerTransport implements TrainerTransport {
  readonly commands: RecordedTrainerCommand[] = [];
  private readonly listeners = new Set<(event: TrainerTransportEvent) => void>();
  connected = false;
  readonly deviceInfo: TrainerDeviceInfo;

  constructor(overrides: Partial<TrainerDeviceInfo> = {}) {
    this.deviceInfo = {
      id: overrides.id ?? 'fake-kickr-core',
      name: overrides.name ?? 'KICKR CORE SIM',
      features: overrides.features ?? null,
      powerRange: overrides.powerRange ?? { minWatts: 0, maxWatts: 1800, incrementWatts: 1 },
      resistanceRange: overrides.resistanceRange ?? null,
      powerTargetSupported: overrides.powerTargetSupported ?? true,
      simulationSupported: overrides.simulationSupported ?? true,
    };
  }

  subscribe(listener: (event: TrainerTransportEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async connect(): Promise<TrainerDeviceInfo> {
    this.connected = true;
    this.emit({ type: 'connected', device: this.deviceInfo });
    return this.deviceInfo;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.emit({ type: 'disconnected', intentional: true });
  }

  async reclaimControl(): Promise<void> {
    this.commands.push({ type: 'reclaim' });
  }

  async setTargetPower(watts: number): Promise<void> {
    if (!this.connected) return;
    this.commands.push({
      type: 'power',
      watts: clampTargetPower(watts, this.deviceInfo.powerRange),
    });
  }

  async setSimulationGrade(gradePercent: number): Promise<void> {
    if (!this.connected) return;
    this.commands.push({ type: 'slope', gradePercent: Math.round(gradePercent * 10) / 10 });
  }

  async releaseLoad(): Promise<boolean> {
    if (!this.connected) return false;
    this.commands.push({ type: 'release' });
    return true;
  }

  simulateTelemetry(data: Partial<TrainerTelemetry>): void {
    this.emit({
      type: 'telemetry',
      data: {
        powerWatts: data.powerWatts ?? null,
        cadenceRpm: data.cadenceRpm ?? null,
        speedKph: data.speedKph ?? null,
        heartRateBpm: data.heartRateBpm ?? null,
        timestampMs: data.timestampMs ?? Date.now(),
      },
    });
  }

  simulateDisconnect(): void {
    this.connected = false;
    this.emit({ type: 'disconnected', intentional: false, reason: 'Simulated drop' });
  }

  simulateReconnect(): void {
    this.connected = true;
    this.emit({ type: 'reconnected', device: this.deviceInfo });
  }

  simulateControlLost(): void {
    this.emit({ type: 'control-lost' });
  }

  private emit(event: TrainerTransportEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
