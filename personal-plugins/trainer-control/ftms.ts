/**
 * Pure Bluetooth SIG FTMS (0x1826) and optional Cycling Power Service (0x1818)
 * binary codecs, tested against Wahoo KICKR CORE packet layouts.
 */

export const FTMS_SERVICE_UUID = 0x1826;
export const FTMS_FEATURE_UUID = 0x2acc;
export const FTMS_INDOOR_BIKE_DATA_UUID = 0x2ad2;
export const FTMS_STATUS_UUID = 0x2ada;
export const FTMS_CONTROL_POINT_UUID = 0x2ad9;
export const FTMS_SUPPORTED_RESISTANCE_RANGE_UUID = 0x2ad6;
export const FTMS_SUPPORTED_POWER_RANGE_UUID = 0x2ad8;

export const CPS_SERVICE_UUID = 0x1818;
export const CPS_MEASUREMENT_UUID = 0x2a63;

export const FTMS_OPCODE = {
  requestControl: 0x00,
  reset: 0x01,
  setTargetResistance: 0x04,
  setTargetPower: 0x05,
  startOrResume: 0x07,
  stopOrPause: 0x08,
  setIndoorBikeSimulation: 0x11,
  responseCode: 0x80,
} as const;

export const FTMS_RESULT = {
  success: 0x01,
  notSupported: 0x02,
  invalidParameter: 0x03,
  operationFailed: 0x04,
  controlNotPermitted: 0x05,
} as const;

export type SupportedPowerRange = {
  minWatts: number;
  maxWatts: number;
  incrementWatts: number;
};

export type SupportedResistanceRange = {
  minLevel: number;
  maxLevel: number;
  incrementLevel: number;
};

export type FitnessMachineFeatures = {
  cadenceSupported: boolean;
  powerMeasurementSupported: boolean;
  resistanceTargetSupported: boolean;
  powerTargetSupported: boolean;
  simulationSupported: boolean;
  rawMachineFeatures: number;
  rawTargetFeatures: number;
};

export type ControlPointResponse = {
  requestOpcode: number;
  resultCode: number;
  ok: boolean;
  label: string;
};

export type IndoorBikeData = {
  speedKph: number | null;
  cadenceRpm: number | null;
  totalDistanceMeters: number | null;
  resistanceLevel: number | null;
  powerWatts: number | null;
  heartRateBpm: number | null;
  elapsedSeconds: number | null;
  remainingSeconds: number | null;
};

export type FitnessMachineStatus =
  | { kind: 'reset' }
  | { kind: 'stopped-by-user'; pause: boolean }
  | { kind: 'stopped-by-safety-key' }
  | { kind: 'started-by-user' }
  | { kind: 'target-power-changed'; watts: number }
  | { kind: 'control-lost' }
  | { kind: 'other'; opcode: number };

export type CyclingPowerMeasurement = {
  powerWatts: number;
  crankRevolutions: number | null;
  lastCrankEventTime1024: number | null;
};

export type SimulationParams = {
  /** Headwind (+)/tailwind (-) speed in m/s. Defaults to 0. */
  windSpeedMps?: number;
  /** Virtual road grade in percent (-40 to +40). */
  gradePercent: number;
  /** Coefficient of rolling resistance (e.g. 0.0040). */
  crr?: number;
  /** Wind resistance coefficient in kg/m (e.g. 0.51). */
  cw?: number;
};

const DEFAULT_POWER_RANGE: SupportedPowerRange = {
  minWatts: 0,
  maxWatts: 4000,
  incrementWatts: 1,
};

function toDataView(input: DataView | Uint8Array): DataView {
  if (input instanceof DataView) return input;
  return new DataView(input.buffer, input.byteOffset, input.byteLength);
}

/** Clamp and snap a requested watt target to the trainer's supported power range. */
export function clampTargetPower(
  watts: number,
  range: SupportedPowerRange = DEFAULT_POWER_RANGE,
): number {
  const safeMin = Math.max(-32768, Math.min(32767, Math.round(range.minWatts)));
  const safeMax = Math.max(safeMin, Math.min(32767, Math.round(range.maxWatts)));
  const step =
    Number.isFinite(range.incrementWatts) && range.incrementWatts >= 1
      ? Math.round(range.incrementWatts)
      : 1;
  const bounded = Math.max(safeMin, Math.min(safeMax, Number.isFinite(watts) ? watts : safeMin));
  const snapped = safeMin + Math.round((bounded - safeMin) / step) * step;
  return Math.max(safeMin, Math.min(safeMax, snapped));
}

export function encodeRequestControl(): Uint8Array {
  return new Uint8Array([FTMS_OPCODE.requestControl]);
}

export function encodeReset(): Uint8Array {
  return new Uint8Array([FTMS_OPCODE.reset]);
}

export function encodeStartOrResume(): Uint8Array {
  return new Uint8Array([FTMS_OPCODE.startOrResume]);
}

export function encodeStopOrPause(action: 'stop' | 'pause'): Uint8Array {
  return new Uint8Array([FTMS_OPCODE.stopOrPause, action === 'stop' ? 0x01 : 0x02]);
}

/** Encode FTMS Set Target Power (0x05) as [0x05, int16_LE(watts)]. */
export function encodeSetTargetPower(watts: number, range?: SupportedPowerRange): Uint8Array {
  const clamped = clampTargetPower(watts, range);
  const bytes = new Uint8Array(3);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, FTMS_OPCODE.setTargetPower);
  view.setInt16(1, clamped, true);
  return bytes;
}

/**
 * Clamp and snap a requested resistance level to the trainer's supported SINT16 range
 * (0x2AD6, resolution 0.1).
 */
export function clampTargetResistance(level: number, range?: SupportedResistanceRange): number {
  const safeMin = range ? Math.max(-3276.8, Math.min(3276.7, range.minLevel)) : 0;
  const safeMax = range ? Math.max(safeMin, Math.min(3276.7, range.maxLevel)) : 100;
  const bounded = Math.max(safeMin, Math.min(safeMax, Number.isFinite(level) ? level : safeMin));
  const step =
    range && Number.isFinite(range.incrementLevel) && range.incrementLevel > 0
      ? range.incrementLevel
      : 0.1;
  const snapped = safeMin + Math.round((bounded - safeMin) / step) * step;
  return Math.max(safeMin, Math.min(safeMax, Number(snapped.toFixed(2))));
}

/**
 * Encode FTMS Set Target Resistance Level (0x04) as [0x04, int16_LE(level * 10)].
 * Matches Bluetooth SIG FTMS.TS.p6 and Supported Resistance Level Range (0x2AD6).
 * Used as a fallback when a trainer advertises resistance control without simulation mode.
 */
export function encodeSetTargetResistance(
  level: number,
  range?: SupportedResistanceRange,
): Uint8Array {
  const clamped = clampTargetResistance(level, range);
  const raw = Math.max(-32768, Math.min(32767, Math.round(clamped * 10)));
  const bytes = new Uint8Array(3);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, FTMS_OPCODE.setTargetResistance);
  view.setInt16(1, raw, true);
  return bytes;
}

/**
 * Encode FTMS Set Indoor Bike Simulation Parameters (0x11):
 * [0x11, wind(int16_LE 0.001 m/s), grade(int16_LE 0.01%), crr(uint8 0.0001), cw(uint8 0.01 kg/m)].
 */
export function encodeIndoorBikeSimulation(params: SimulationParams): Uint8Array {
  const windMps = Number.isFinite(params.windSpeedMps) ? params.windSpeedMps! : 0;
  const grade = Number.isFinite(params.gradePercent) ? params.gradePercent : 0;
  const crr = Number.isFinite(params.crr) ? params.crr! : 0.004;
  const cw = Number.isFinite(params.cw) ? params.cw! : 0.51;

  const windRaw = Math.max(-32768, Math.min(32767, Math.round(windMps * 1000)));
  const gradeRaw = Math.max(-4000, Math.min(4000, Math.round(grade * 100)));
  const crrRaw = Math.max(0, Math.min(255, Math.round(crr * 10000)));
  const cwRaw = Math.max(0, Math.min(255, Math.round(cw * 100)));

  const bytes = new Uint8Array(7);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, FTMS_OPCODE.setIndoorBikeSimulation);
  view.setInt16(1, windRaw, true);
  view.setInt16(3, gradeRaw, true);
  view.setUint8(5, crrRaw);
  view.setUint8(6, cwRaw);
  return bytes;
}

/** Map a virtual slope percentage (-10..+20%) to a trainer's fallback resistance range. */
export function slopeToResistanceLevel(
  gradePercent: number,
  range: SupportedResistanceRange = { minLevel: 0, maxLevel: 10, incrementLevel: 0.5 },
): number {
  const span = Math.max(0, range.maxLevel - range.minLevel);
  if (span === 0) return range.minLevel;
  const ratio = Math.max(0, Math.min(1, (gradePercent + 5) / 20));
  const raw = range.minLevel + ratio * span;
  const step = range.incrementLevel > 0 ? range.incrementLevel : 0.5;
  const snapped = range.minLevel + Math.round((raw - range.minLevel) / step) * step;
  return Math.max(range.minLevel, Math.min(range.maxLevel, Number(snapped.toFixed(2))));
}

export function parseFitnessMachineFeature(
  raw: DataView | Uint8Array,
): FitnessMachineFeatures | null {
  const view = toDataView(raw);
  if (view.byteLength < 8) return null;
  const machine = view.getUint32(0, true);
  const target = view.getUint32(4, true);
  return {
    cadenceSupported: (machine & (1 << 1)) !== 0,
    powerMeasurementSupported: (machine & (1 << 14)) !== 0,
    resistanceTargetSupported: (target & (1 << 2)) !== 0,
    powerTargetSupported: (target & (1 << 3)) !== 0,
    simulationSupported: (target & (1 << 13)) !== 0,
    rawMachineFeatures: machine,
    rawTargetFeatures: target,
  };
}

export function parseSupportedPowerRange(raw: DataView | Uint8Array): SupportedPowerRange | null {
  const view = toDataView(raw);
  if (view.byteLength < 6) return null;
  const minWatts = view.getInt16(0, true);
  const maxWatts = view.getInt16(2, true);
  const incrementWatts = Math.max(1, view.getUint16(4, true));
  if (maxWatts < minWatts) return null;
  return { minWatts, maxWatts, incrementWatts };
}

export function parseSupportedResistanceRange(
  raw: DataView | Uint8Array,
): SupportedResistanceRange | null {
  const view = toDataView(raw);
  if (view.byteLength < 6) return null;
  const minLevel = view.getInt16(0, true) / 10;
  const maxLevel = view.getInt16(2, true) / 10;
  const incrementLevel = Math.max(0.1, view.getUint16(4, true) / 10);
  if (maxLevel < minLevel) return null;
  return { minLevel, maxLevel, incrementLevel };
}

const RESULT_LABELS: Record<number, string> = {
  [FTMS_RESULT.success]: 'Success',
  [FTMS_RESULT.notSupported]: 'Command not supported by trainer',
  [FTMS_RESULT.invalidParameter]: 'Invalid target parameter',
  [FTMS_RESULT.operationFailed]: 'Trainer rejected the command',
  [FTMS_RESULT.controlNotPermitted]: 'Trainer control permission required',
};

export function parseControlPointResponse(raw: DataView | Uint8Array): ControlPointResponse | null {
  const view = toDataView(raw);
  if (view.byteLength < 3 || view.getUint8(0) !== FTMS_OPCODE.responseCode) return null;
  const requestOpcode = view.getUint8(1);
  const resultCode = view.getUint8(2);
  return {
    requestOpcode,
    resultCode,
    ok: resultCode === FTMS_RESULT.success,
    label: RESULT_LABELS[resultCode] ?? `Unknown result (0x${resultCode.toString(16)})`,
  };
}

/**
 * Parse FTMS Indoor Bike Data (0x2AD2) per Bluetooth SIG FTMS 1.0 Section 4.9.
 * Note: Bit 0 (More Data) is inverted — Instantaneous Speed is present when bit 0 === 0.
 */
export function parseIndoorBikeData(raw: DataView | Uint8Array): IndoorBikeData | null {
  const view = toDataView(raw);
  if (view.byteLength < 2) return null;
  const flags = view.getUint16(0, true);
  let offset = 2;

  const canRead = (bytes: number) => offset + bytes <= view.byteLength;

  let speedKph: number | null = null;
  let cadenceRpm: number | null = null;
  let totalDistanceMeters: number | null = null;
  let resistanceLevel: number | null = null;
  let powerWatts: number | null = null;
  let heartRateBpm: number | null = null;
  let elapsedSeconds: number | null = null;
  let remainingSeconds: number | null = null;

  // Bit 0: More Data (0 = Instantaneous Speed present, 1 = omitted)
  if ((flags & 0x0001) === 0) {
    if (!canRead(2)) return null;
    speedKph = view.getUint16(offset, true) / 100;
    offset += 2;
  }
  // Bit 1: Average Speed present (uint16)
  if ((flags & 0x0002) !== 0) {
    if (!canRead(2)) return null;
    offset += 2;
  }
  // Bit 2: Instantaneous Cadence present (uint16, 0.5 rpm)
  if ((flags & 0x0004) !== 0) {
    if (!canRead(2)) return null;
    cadenceRpm = view.getUint16(offset, true) * 0.5;
    offset += 2;
  }
  // Bit 3: Average Cadence present (uint16)
  if ((flags & 0x0008) !== 0) {
    if (!canRead(2)) return null;
    offset += 2;
  }
  // Bit 4: Total Distance present (uint24, meters)
  if ((flags & 0x0010) !== 0) {
    if (!canRead(3)) return null;
    totalDistanceMeters =
      view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);
    offset += 3;
  }
  // Bit 5: Resistance Level present (sint16)
  if ((flags & 0x0020) !== 0) {
    if (!canRead(2)) return null;
    resistanceLevel = view.getInt16(offset, true);
    offset += 2;
  }
  // Bit 6: Instantaneous Power present (sint16, watts)
  if ((flags & 0x0040) !== 0) {
    if (!canRead(2)) return null;
    powerWatts = view.getInt16(offset, true);
    offset += 2;
  }
  // Bit 7: Average Power present (sint16)
  if ((flags & 0x0080) !== 0) {
    if (!canRead(2)) return null;
    offset += 2;
  }
  // Bit 8: Expended Energy present (Total uint16 + Per Hour uint16 + Per Minute uint8 = 5 bytes)
  if ((flags & 0x0100) !== 0) {
    if (!canRead(5)) return null;
    offset += 5;
  }
  // Bit 9: Heart Rate present (uint8, bpm)
  if ((flags & 0x0200) !== 0) {
    if (!canRead(1)) return null;
    const hr = view.getUint8(offset);
    if (hr > 0 && hr <= 250) heartRateBpm = hr;
    offset += 1;
  }
  // Bit 10: Metabolic Equivalent present (uint8)
  if ((flags & 0x0400) !== 0) {
    if (!canRead(1)) return null;
    offset += 1;
  }
  // Bit 11: Elapsed Time present (uint16, seconds)
  if ((flags & 0x0800) !== 0) {
    if (!canRead(2)) return null;
    elapsedSeconds = view.getUint16(offset, true);
    offset += 2;
  }
  // Bit 12: Remaining Time present (uint16, seconds)
  if ((flags & 0x1000) !== 0) {
    if (!canRead(2)) return null;
    remainingSeconds = view.getUint16(offset, true);
  }

  return {
    speedKph,
    cadenceRpm,
    totalDistanceMeters,
    resistanceLevel,
    powerWatts,
    heartRateBpm,
    elapsedSeconds,
    remainingSeconds,
  };
}

export function parseFitnessMachineStatus(raw: DataView | Uint8Array): FitnessMachineStatus | null {
  const view = toDataView(raw);
  if (view.byteLength < 1) return null;
  const opcode = view.getUint8(0);
  if (opcode === 0x01) return { kind: 'reset' };
  if (opcode === 0x02) {
    const param = view.byteLength >= 2 ? view.getUint8(1) : 0x01;
    return { kind: 'stopped-by-user', pause: param === 0x02 };
  }
  if (opcode === 0x03) return { kind: 'stopped-by-safety-key' };
  if (opcode === 0x04) return { kind: 'started-by-user' };
  if (opcode === 0x08 && view.byteLength >= 3) {
    return { kind: 'target-power-changed', watts: view.getInt16(1, true) };
  }
  if (opcode === 0xff) return { kind: 'control-lost' };
  return { kind: 'other', opcode };
}

/**
 * Parse Cycling Power Measurement (0x2A63) as an optional telemetry fallback when
 * a trainer omits power or cadence from FTMS Indoor Bike Data (0x2AD2).
 */
export function parseCyclingPowerMeasurement(
  raw: DataView | Uint8Array,
): CyclingPowerMeasurement | null {
  const view = toDataView(raw);
  if (view.byteLength < 4) return null;
  const flags = view.getUint16(0, true);
  const powerWatts = view.getInt16(2, true);
  let offset = 4;

  // Bit 0: Pedal Power Balance (uint8)
  if ((flags & 0x0001) !== 0) offset += 1;
  // Bit 2: Accumulated Torque (uint16)
  if ((flags & 0x0004) !== 0) offset += 2;
  // Bit 4: Wheel Revolution Data (uint32 + uint16 = 6 bytes)
  if ((flags & 0x0010) !== 0) offset += 6;

  let crankRevolutions: number | null = null;
  let lastCrankEventTime1024: number | null = null;
  if ((flags & 0x0020) !== 0 && offset + 4 <= view.byteLength) {
    crankRevolutions = view.getUint16(offset, true);
    lastCrankEventTime1024 = view.getUint16(offset + 2, true);
  }
  return { powerWatts, crankRevolutions, lastCrankEventTime1024 };
}

/** Derive instantaneous cadence (rpm) from consecutive CPS crank revolution samples. */
export function computeCrankCadenceRpm(
  prev: { revolutions: number; eventTime1024: number },
  next: { revolutions: number; eventTime1024: number },
): number | null {
  const deltaRevs = (next.revolutions - prev.revolutions) & 0xffff;
  const deltaTicks = (next.eventTime1024 - prev.eventTime1024) & 0xffff;
  if (deltaTicks === 0) return deltaRevs === 0 ? 0 : null;
  if (deltaRevs === 0) return 0;
  const rpm = (deltaRevs / (deltaTicks / 1024)) * 60;
  if (!Number.isFinite(rpm) || rpm < 0 || rpm > 250) return null;
  return Math.round(rpm * 2) / 2;
}
