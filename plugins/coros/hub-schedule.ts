import { z } from 'zod';
import type { HubProgram } from './hub-export';
import { compactDay } from './normalize';
import { CorosError, type CorosReader } from './transport';
import { isSignedWith } from './workout-export';

/** What identifies a workout in the Training Hub calendar, to remove it later. */
export type HubRef = { planId: string; idInPlan: string; planProgramId: string };

const identifier = z.union([z.string(), z.number()]).transform(String);
const calendarSchema = z
  .object({
    id: identifier.optional(),
    maxIdInPlan: z.coerce.number().int().nonnegative().optional(),
    entities: z
      .array(z.object({ idInPlan: identifier, planProgramId: identifier.optional() }).loose())
      .nullable()
      .optional(),
    // Only read to recognise an entry: a list in another shape proves nothing, and stops nothing.
    programs: z
      .array(
        z
          .object({ idInPlan: identifier, name: z.string(), overview: z.string() })
          .partial()
          .loose(),
      )
      .nullish()
      .catch(null),
  })
  .loose();

async function calendarDay(client: CorosReader, day: string) {
  const parsed = calendarSchema.safeParse(
    await client.get('/training/schedule/query', {
      startDate: day,
      endDate: day,
      supportRestExercise: 1,
    }),
  );
  if (!parsed.success)
    throw new CorosError('invalid_payload', 'COROS returned an unreadable training calendar.');
  return parsed.data;
}

/**
 * Puts a program on the calendar the way the Training Hub editor does. The calendar entry
 * number is the day's highest one plus one, so two workouts are never sent at the same time.
 */
export async function scheduleProgram(
  client: CorosReader,
  date: string,
  program: HubProgram,
): Promise<HubRef> {
  const day = compactDay(date);
  const idInPlan = ((await calendarDay(client, day)).maxIdInPlan ?? 0) + 1;
  await client.write('/training/schedule/update', {
    entities: [{ happenDay: day, idInPlan, sortNoInSchedule: 1 }],
    programs: [{ ...program, idInPlan }],
    versionObjects: [{ id: idInPlan, status: 1 }],
    pbVersion: program.pbVersion,
  });
  // The update answers without identifiers: the day is read again to find the new entry.
  const after = await calendarDay(client, day);
  const entry = after.entities?.find((entity) => entity.idInPlan === String(idInPlan));
  if (!after.id || !entry)
    throw new CorosError('invalid_payload', 'COROS did not show the workout on its calendar.');
  return {
    planId: after.id,
    idInPlan: String(idInPlan),
    planProgramId: entry.planProgramId ?? String(idInPlan),
  };
}

/**
 * Finds a workout sent through the MCP, by its number on a day. COROS does not tell which account
 * the MCP is signed in to, and on another one the same number is another workout, possibly sent by
 * this app too: the entry must also show the code sent with it. Null when it does not.
 */
export async function findScheduled(
  client: CorosReader,
  date: string,
  idInPlan: string,
  code: string,
): Promise<HubRef | null> {
  const calendar = await calendarDay(client, compactDay(date));
  const entry = calendar.entities?.find((entity) => entity.idInPlan === idInPlan);
  const program = calendar.programs?.find((item) => item.idInPlan === idInPlan);
  if (!calendar.id || !entry || !program || !isSignedWith(program, code)) return null;
  return { planId: calendar.id, idInPlan, planProgramId: entry.planProgramId ?? idInPlan };
}

/** Removes a workout this app put on the Training Hub calendar. */
export async function removeScheduled(client: CorosReader, ref: HubRef) {
  await client.write('/training/schedule/update', {
    versionObjects: [
      { id: ref.idInPlan, planProgramId: ref.planProgramId, planId: ref.planId, status: 3 },
    ],
    pbVersion: 2,
  });
}
