import { z } from 'zod';

// A leaf module so both the event schema and the race history projection can read one
// list. domain.ts owns the event and already imports race-history.ts, so without this
// the two cannot share a race type — which is how the history came to type a cycling
// race as a trail race.
export const raceTypes = ['trail', 'road', 'cycling'] as const;
export type RaceType = (typeof raceTypes)[number];
export const raceTypeLabels: Record<RaceType, string> = {
  trail: 'Trail',
  road: 'Road',
  cycling: 'Cycling',
};
export const raceTypeSchema = z
  .enum(raceTypes)
  .describe(
    'Road: a road or flat race, prepared with a target and a short plan. Trail: a trail race, prepared with its course, aid stations and nutrition. Cycling: a cycling race, prepared like a trail race and paced in watts from recorded power. A race stored without a type is a trail race.',
  );
