import { crc32, deflateRawSync } from 'node:zlib';
import { Encoder, Profile, type FileIdMesg, type RecordMesg } from '@garmin/fitsdk';

export function outdoorFit() {
  const encoder = new Encoder();
  const identity: FileIdMesg = {
    type: 'activity',
    manufacturer: 'development',
    product: 1,
    timeCreated: new Date('2026-10-24T06:00:00Z'),
  };
  encoder.onMesg(Profile.MesgNum.FILE_ID, identity);
  for (let i = 0; i < 30; i++) {
    const record: RecordMesg = {
      positionLat: Math.round(((45 + i * 0.001) * 2 ** 31) / 180),
      positionLong: Math.round((6 * 2 ** 31) / 180),
      timestamp: new Date(Date.UTC(2026, 9, 24, 6, i)),
      altitude: 900 + i * 5,
      heartRate: 157,
    };
    encoder.onMesg(Profile.MesgNum.RECORD, record);
  }
  return encoder.close();
}

// Single-file ZIP fixture, with independent CRC and size fields for corruption tests.
export function activityZip(source: Uint8Array, filename = 'private-watch.FIT', stored = false) {
  const name = Buffer.from(filename);
  const bytes = stored ? source : deflateRawSync(source);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(stored ? 0 : 8, 8);
  local.writeUInt32LE(crc32(source), 14);
  local.writeUInt32LE(bytes.length, 18);
  local.writeUInt32LE(source.length, 22);
  local.writeUInt16LE(name.length, 26);
  const directory = Buffer.alloc(46);
  directory.writeUInt32LE(0x02014b50);
  directory.writeUInt16LE(20, 4);
  local.copy(directory, 6, 4, 30);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + bytes.length, 16);
  return Buffer.concat([local, name, bytes, directory, name, end]);
}
