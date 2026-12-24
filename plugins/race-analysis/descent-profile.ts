import { descentRideLimit, type DescentProfile } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { listCyclingRidesWithRoute, readActivityRoute } from '../activity-records/public/server';
import { descentProfileFrom, descentSamples } from './descent-speed';
import { parseTrack } from './parse';

type Sample = ReturnType<typeof descentSamples>[number];

/** The rider's descending speed, read from a bounded window of their own recent rides. */
export async function descentProfileForPlanning(tx: Transaction): Promise<DescentProfile> {
  const candidates = await listCyclingRidesWithRoute(tx, descentRideLimit);
  const samples: Sample[] = [];
  let ridesMeasured = 0;
  for (const candidate of candidates) {
    const stored = await readActivityRoute(tx, candidate.id);
    if (!stored?.gpx) continue;
    try {
      const parsed = parseTrack(
        { name: 'ride.gpx', bytes: new TextEncoder().encode(stored.gpx) },
        'reference',
      );
      const found = descentSamples(parsed.points);
      if (!found.length) continue;
      ridesMeasured += 1;
      samples.push(...found);
    } catch {
      continue;
    }
  }
  return descentProfileFrom(samples, ridesMeasured);
}
