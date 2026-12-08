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
  releaseLoad(): Promise<void>;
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

type QueueItem = {
  coalesceKey?: string;
  run: () => Promise<void>;
  resolve: () => void;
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

  constructor(private readonly timeoutMs: number = DEFAULT_WRITE_TIMEOUT_MS) {}

  enqueue(run: () => Promise<void>, coalesceKey?: string): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('Trainer connection closed.'));
    }
    if (coalesceKey) {
      // Replace any waiting item sharing the same coalesce key so stale targets are skipped.
      for (let i = this.items.length - 1; i >= 0; i--) {
        const existing = this.items[i];
        if (existing?.coalesceKey === coalesceKey) {
          this.items.splice(i, 1);
          existing.resolve();
        }
      }
    }
    return new Promise<void>((resolve, reject) => {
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
          item.resolve();
        } catch (err) {
          item.reject(err);
        }
      }
    } finally {
      this.active = false;
    }
  }

  private async runWithTimeout(run: () => Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        run(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error('Trainer did not acknowledge the Bluetooth command in time.'));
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

export class WebBluetoothTrainerTransport implements TrainerTransport {
  private readonly listeners = new Set<(event: TrainerTransportEvent) => void>();
  private queue = new GattWriteQueue();
  private device: BluetoothDeviceLike | null = null;
  private deviceInfo: TrainerDeviceInfo | null = null;
  private controlPoint: BluetoothCharacteristicLike | null = null;
  private indoorBikeData: BluetoothCharacteristicLike | null = null;
  private statusChar: BluetoothCharacteristicLike | null = null;
  private cpsMeasurement: BluetoothCharacteristicLike | null = null;

  private intentionalDisconnect = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingResponses = new Map<number, (response: ControlPointResponse) => void>();
  private lastTargetSignature: string | null = null;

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
    const resolver = this.pendingResponses.get(response.requestOpcode);
    if (resolver) {
      this.pendingResponses.delete(response.requestOpcode);
      resolver(response);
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
    if (status?.kind === 'control-lost') {
      this.lastTargetSignature = null;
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
    this.detachCharacteristics();
    this.lastTargetSignature = null;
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
  ) {}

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
    this.clearReconnectTimer();
    this.intentionalDisconnect = false;
    this.queue.dispose();
    this.queue = new GattWriteQueue();

    const device = await bluetooth.requestDevice({
      filters: [{ services: [FTMS_SERVICE_UUID] }],
      optionalServices: [CPS_SERVICE_UUID],
    });

    if (this.device && this.device !== device) {
      this.device.removeEventListener('gattserverdisconnected', this.handleDisconnectedEvent);
      if (this.device.gatt?.connected) {
        this.device.gatt.disconnect();
      }
    }

    this.device = device;
    device.addEventListener('gattserverdisconnected', this.handleDisconnectedEvent);

    const info = await this.openGattSession(device);
    this.emit({ type: 'connected', device: info });
    return info;
  }

  async disconnect(): Promise<void> {
    this.clearReconnectTimer();
    this.intentionalDisconnect = true;
    if (this.controlPoint && this.device?.gatt?.connected) {
      try {
        await this.releaseLoad();
      } catch {
        // Best-effort release before closing GATT.
      }
    }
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
    this.lastTargetSignature = null;
    this.emit({ type: 'disconnected', intentional: true });
  }

  async reclaimControl(): Promise<void> {
    if (!this.controlPoint || !this.device?.gatt?.connected) {
      throw new Error('Trainer is not connected.');
    }
    this.lastTargetSignature = null;
    await this.runHandshake();
  }

  async setTargetPower(watts: number): Promise<void> {
    if (!this.controlPoint || !this.device?.gatt?.connected) return;
    const range = this.deviceInfo?.powerRange ?? DEFAULT_POWER_RANGE;
    const clamped = clampTargetPower(watts, range);
    const sig = `erg:${clamped}`;
    if (sig === this.lastTargetSignature) return;
    await this.enqueueControlWrite(
      encodeSetTargetPower(clamped, range),
      FTMS_OPCODE.setTargetPower,
      'target',
    );
    this.lastTargetSignature = sig;
  }

  async setSimulationGrade(gradePercent: number): Promise<void> {
    if (!this.controlPoint || !this.device?.gatt?.connected) return;
    const rounded = Math.round(gradePercent * 10) / 10;
    const sig = `slope:${rounded.toFixed(1)}`;
    if (sig === this.lastTargetSignature) return;
    const useSim = this.deviceInfo?.simulationSupported ?? true;
    if (useSim) {
      await this.enqueueControlWrite(
        encodeIndoorBikeSimulation({ gradePercent: rounded }),
        FTMS_OPCODE.setIndoorBikeSimulation,
        'target',
      );
    } else {
      const level = slopeToResistanceLevel(rounded, this.deviceInfo?.resistanceRange ?? undefined);
      await this.enqueueControlWrite(
        encodeSetTargetResistance(level, this.deviceInfo?.resistanceRange ?? undefined),
        FTMS_OPCODE.setTargetResistance,
        'target',
      );
    }
    this.lastTargetSignature = sig;
  }

  async releaseLoad(): Promise<void> {
    if (!this.controlPoint || !this.device?.gatt?.connected) return;
    this.lastTargetSignature = null;
    const useSim = this.deviceInfo?.simulationSupported ?? true;
    if (useSim) {
      await this.enqueueControlWrite(
        encodeIndoorBikeSimulation({ gradePercent: 0 }),
        FTMS_OPCODE.setIndoorBikeSimulation,
        'target',
      );
      return;
    }
    if (this.deviceInfo?.features?.resistanceTargetSupported) {
      await this.enqueueControlWrite(
        encodeSetTargetResistance(0, this.deviceInfo.resistanceRange ?? undefined),
        FTMS_OPCODE.setTargetResistance,
        'target',
      );
      return;
    }
    await this.enqueueControlWrite(encodeStopOrPause('pause'), FTMS_OPCODE.stopOrPause, 'target');
  }

  private async openGattSession(device: BluetoothDeviceLike): Promise<TrainerDeviceInfo> {
    if (!device.gatt) {
      throw new Error('Selected Bluetooth device does not expose a GATT server.');
    }
    const server = await device.gatt.connect();
    const ftms = await server.getPrimaryService(FTMS_SERVICE_UUID);

    const features = await this.readOptionalCharacteristic(
      ftms,
      FTMS_FEATURE_UUID,
      parseFitnessMachineFeature,
    );
    const powerRange =
      (await this.readOptionalCharacteristic(
        ftms,
        FTMS_SUPPORTED_POWER_RANGE_UUID,
        parseSupportedPowerRange,
      )) ?? DEFAULT_POWER_RANGE;
    const resistanceRange = await this.readOptionalCharacteristic(
      ftms,
      FTMS_SUPPORTED_RESISTANCE_RANGE_UUID,
      parseSupportedResistanceRange,
    );

    this.ftmsSawPower = false;
    this.ftmsSawCadence = false;
    this.lastCrankSample = null;
    this.lastTargetSignature = null;

    // Subscribe to Indoor Bike Data (0x2AD2)
    try {
      const bikeData = await ftms.getCharacteristic(FTMS_INDOOR_BIKE_DATA_UUID);
      bikeData.addEventListener('characteristicvaluechanged', this.handleIndoorBikeDataEvent);
      await bikeData.startNotifications();
      this.indoorBikeData = bikeData;
    } catch {
      // Optional fallback to CPS below.
    }

    // Subscribe to Fitness Machine Status (0x2ADA)
    try {
      const status = await ftms.getCharacteristic(FTMS_STATUS_UUID);
      status.addEventListener('characteristicvaluechanged', this.handleStatusEvent);
      await status.startNotifications();
      this.statusChar = status;
    } catch {
      // Some trainers omit 0x2ADA.
    }

    // Optional Cycling Power Service (0x1818 / 0x2A63) fallback
    try {
      const cps = await server.getPrimaryService(CPS_SERVICE_UUID);
      const measurement = await cps.getCharacteristic(CPS_MEASUREMENT_UUID);
      measurement.addEventListener('characteristicvaluechanged', this.handleCpsEvent);
      await measurement.startNotifications();
      this.cpsMeasurement = measurement;
    } catch {
      // CPS is optional.
    }

    // Control Point (0x2AD9): MUST enable indications BEFORE writing Request Control (0x00).
    const controlPoint = await ftms.getCharacteristic(FTMS_CONTROL_POINT_UUID);
    controlPoint.addEventListener('characteristicvaluechanged', this.handleControlPointEvent);
    await controlPoint.startNotifications();
    this.controlPoint = controlPoint;

    await this.runHandshake();

    const info: TrainerDeviceInfo = {
      id: device.id,
      name: device.name?.trim() || 'FTMS Smart Trainer',
      features,
      powerRange,
      resistanceRange,
      simulationSupported: features ? features.simulationSupported : true,
    };
    this.deviceInfo = info;
    return info;
  }

  private async runHandshake(): Promise<void> {
    await this.enqueueControlWrite(encodeRequestControl(), FTMS_OPCODE.requestControl);
    await this.enqueueControlWrite(encodeStartOrResume(), FTMS_OPCODE.startOrResume);
  }

  private async enqueueControlWrite(
    payload: Uint8Array,
    opcode: number,
    coalesceKey?: string,
  ): Promise<void> {
    await this.queue.enqueue(async () => {
      const char = this.controlPoint;
      if (!char || !this.device?.gatt?.connected) {
        throw new Error('Trainer is disconnected.');
      }
      const responsePromise = new Promise<ControlPointResponse>((resolve) => {
        this.pendingResponses.set(opcode, resolve);
      });
      try {
        await writeCharacteristic(char, payload);
        const response = await responsePromise;
        if (!response.ok) {
          throw new Error(`Trainer rejected command (0x${opcode.toString(16)}): ${response.label}`);
        }
      } finally {
        this.pendingResponses.delete(opcode);
      }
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

  private detachCharacteristics(): void {
    this.pendingResponses.clear();
    if (this.controlPoint) {
      this.controlPoint.removeEventListener(
        'characteristicvaluechanged',
        this.handleControlPointEvent,
      );
      this.controlPoint = null;
    }
    if (this.indoorBikeData) {
      this.indoorBikeData.removeEventListener(
        'characteristicvaluechanged',
        this.handleIndoorBikeDataEvent,
      );
      this.indoorBikeData = null;
    }
    if (this.statusChar) {
      this.statusChar.removeEventListener('characteristicvaluechanged', this.handleStatusEvent);
      this.statusChar = null;
    }
    if (this.cpsMeasurement) {
      this.cpsMeasurement.removeEventListener('characteristicvaluechanged', this.handleCpsEvent);
      this.cpsMeasurement = null;
    }
  }

  private scheduleReconnect(attemptIndex: number): void {
    if (attemptIndex >= RECONNECT_DELAYS_MS.length || this.intentionalDisconnect || !this.device) {
      return;
    }
    const delayMs = RECONNECT_DELAYS_MS[attemptIndex] ?? 8000;
    this.emit({
      type: 'reconnecting',
      attempt: attemptIndex + 1,
      maxAttempts: RECONNECT_DELAYS_MS.length,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.tryReconnect(attemptIndex);
    }, delayMs);
  }

  private async tryReconnect(attemptIndex: number): Promise<void> {
    if (this.intentionalDisconnect || !this.device) return;
    try {
      this.queue.dispose();
      this.queue = new GattWriteQueue();
      const info = await this.openGattSession(this.device);
      this.emit({ type: 'reconnected', device: info });
    } catch {
      this.scheduleReconnect(attemptIndex + 1);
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

  async releaseLoad(): Promise<void> {
    if (!this.connected) return;
    this.commands.push({ type: 'release' });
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
