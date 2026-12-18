import {
  getNavigatorBluetooth,
  type BluetoothCharacteristicLike,
  type BluetoothDeviceLike,
  type BluetoothLike,
} from './transport';

export type HeartReading = { bpm: number; at: number; source?: 'sensor' | 'trainer' };
export type HeartStatus = 'off' | 'connecting' | 'connected' | 'reconnecting' | 'failed';

export function parseHeartRate(view: DataView): number | null {
  if (view.byteLength < 2) return null;
  const flags = view.getUint8(0);
  // Contact detection supported, but no skin contact.
  if ((flags & 6) === 4 || (flags & 1 && view.byteLength < 3)) return null;
  const bpm = flags & 1 ? view.getUint16(1, true) : view.getUint8(1);
  return bpm >= 1 && bpm <= 300 ? bpm : null;
}

export function currentHeart(
  direct: HeartReading | null,
  relay: HeartReading | null,
  now: number,
): HeartReading | null {
  const fresh = (sample: HeartReading | null) =>
    sample && now - sample.at < 5000 && sample.bpm >= 1 && sample.bpm <= 300;
  if (direct && fresh(direct)) return { ...direct, source: 'sensor' };
  if (relay && fresh(relay)) return { ...relay, source: 'trainer' };
  return null;
}

/** One independent GATT connection. Never issue FTMS commands or pause the ride here. */
export class HeartSensor {
  private device?: BluetoothDeviceLike;
  get deviceId() {
    return this.device?.id;
  }
  private stream?: BluetoothCharacteristicLike;
  private generation = 0;
  private retry?: ReturnType<typeof setTimeout>;
  constructor(
    private readonly status: (state: HeartStatus, name?: string) => void,
    private readonly reading: (value: HeartReading | null) => void,
  ) {}
  private measure = (event: Event) => {
    const view = (event.target as BluetoothCharacteristicLike | null)?.value;
    const bpm = view ? parseHeartRate(view) : null;
    this.reading(bpm ? { bpm, at: Date.now() } : null);
  };
  private detach() {
    this.stream?.removeEventListener('characteristicvaluechanged', this.measure);
    this.stream = undefined;
    this.device?.removeEventListener('gattserverdisconnected', this.lost);
    this.reading(null);
  }
  disconnect() {
    this.generation++;
    clearTimeout(this.retry);
    this.detach();
    if (this.device?.gatt?.connected) this.device.gatt.disconnect();
    this.device = undefined;
    this.status('off');
  }
  private lost = () => this.reconnect(0);
  private reconnect(attempt: number) {
    this.detach();
    clearTimeout(this.retry);
    const generation = ++this.generation;
    if (attempt >= 4) {
      this.disconnect();
      this.status('failed');
      return;
    }
    this.status('reconnecting', this.device?.name ?? undefined);
    this.retry = setTimeout(
      () => void this.subscribe(generation, attempt + 1),
      1000 * 2 ** attempt,
    );
  }
  private async subscribe(generation: number, attempt: number) {
    const device = this.device;
    if (!device?.gatt || generation !== this.generation) return;
    try {
      const server = await device.gatt.connect();
      if (generation !== this.generation) {
        if (this.device !== device && server.connected) server.disconnect();
        return;
      }
      device.addEventListener('gattserverdisconnected', this.lost);
      const service = await server.getPrimaryService(0x180d);
      const stream = await service.getCharacteristic(0x2a37);
      if (generation !== this.generation) return;
      this.stream = stream;
      stream.addEventListener('characteristicvaluechanged', this.measure);
      await stream.startNotifications();
      if (generation === this.generation)
        this.status('connected', device.name ?? 'Heart rate sensor');
    } catch {
      if (generation !== this.generation) return;
      if (attempt) this.reconnect(attempt);
      else {
        this.disconnect();
        this.status('failed');
      }
    }
  }
  async connect(trainerId?: string, bluetooth: BluetoothLike | null = getNavigatorBluetooth()) {
    this.disconnect();
    if (!bluetooth) return;
    const generation = this.generation;
    this.status('connecting');
    try {
      const device = await bluetooth.requestDevice({ filters: [{ services: [0x180d] }] });
      if (generation !== this.generation) return;
      if (!device.gatt || device.id === trainerId) {
        this.status('failed');
        return;
      }
      this.device = device;
      await this.subscribe(generation, 0);
    } catch (error) {
      if (generation === this.generation)
        this.status(error instanceof Error && error.name === 'NotFoundError' ? 'off' : 'failed');
    }
  }
}
