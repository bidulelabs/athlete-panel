import { randomUUID } from 'node:crypto';
import {
  eventSchema,
  type ResultDesignation,
  type PastRaceDraft,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { applyCommands } from './engine';
import { fail } from './engine/errors';

// Only the dedicated, evidence-checked operation may supply immutable import fields.
// Neither event.create nor event.update accepts them in an ordinary training edit.
export function createPastRace(
  state: WorkspaceState,
  draft: PastRaceDraft,
  id = randomUUID() as string,
  resultDesignation?: ResultDesignation,
) {
  const { date, title, raceType, multiStageTotal, ...pastRace } = draft;
  if (multiStageTotal) fail('INVALID_RACE', 'Choose one race before creating an entry.');
  const result = applyCommands(
    state,
    [
      {
        action: 'event.create',
        values: {
          id,
          ...(resultDesignation && { resultDesignation }),
          kind: 'race',
          date,
          title,
          raceType,
        },
      },
    ],
    { actor: 'owner' },
  );
  const event = result.state.events.find((e) => e.id === id);
  const [change] = result.changes;
  if (!event || change?.id !== id || change.before || result.changes.length !== 1)
    fail('HISTORY_CONFLICT', 'Only one new race may be saved. No other changes are allowed.');
  event.pastRace = eventSchema.parse({
    ...event,
    pastRace: { ...pastRace, original: { date, title, raceType } },
  }).pastRace;
  change.after = event;
  return result;
}
