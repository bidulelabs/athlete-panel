import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';
import { raceFileLimit } from '@athlete-panel/contracts';
import type { UploadedFile } from '../../packages/plugin-sdk/src';

// Garmin returns one original activity in a ZIP. Never extract paths or retain
// the archive, its filename, or unrelated sensor files.
export async function extractGarminActivity(archive: Buffer): Promise<UploadedFile | null> {
  const zip = await fromBufferPromise(archive, { strictFileNames: true, validateEntrySizes: true });
  try {
    if (zip.entryCount !== 1) return null;
    for await (const entry of zip.eachEntry()) {
      const ext = /^[^/\\]+\.(fit|gpx)$/i.exec(entry.fileName)?.[1]?.toLowerCase();
      const kind = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (
        !ext ||
        entry.fileName.includes('\0') ||
        (kind && kind !== 0x8000) ||
        entry.isEncrypted() ||
        !entry.canDecodeFileData() ||
        entry.uncompressedSize < 1 ||
        entry.uncompressedSize > raceFileLimit
      )
        return null;
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > entry.uncompressedSize) return null;
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks, size);
      if (size !== entry.uncompressedSize || crc32(bytes) !== entry.crc32) return null;
      return { name: 'activity.' + ext, bytes };
    }
    return null;
  } finally {
    zip.close();
  }
}
