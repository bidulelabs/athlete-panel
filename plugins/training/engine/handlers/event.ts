import { resultIdentityProblem } from '../../result-evidence';
import { fail } from '../errors';
import { eventSchema, type Command } from '@athlete-panel/contracts';
import type { CommandContext } from '../context';
import { deleteRehearsalsWithoutRaceOrSession } from './rehearsal';
import { deleteReviewsWithoutRace } from './race-review';
import { deleteScenariosWithoutRace } from './race-scenario';

export function handleEvent(
  context: CommandContext,
  command: Extract<Command, { action: 'event.create' | 'event.update' | 'event.delete' }>,
): void {
  const { state, createId, get } = context;
  switch (command.action) {
    case 'event.create': {
      state.events.push(
        eventSchema.parse({ ...command.values, id: createId(command.values.id), revision: 1 }),
      );
      break;
    }
    case 'event.update': {
      const { priority, raceEdition, resultDesignation, ...otherValues } = command.values;
      const event = get(state.events, command.id, command.expectedRevision);
      Object.assign(event, otherValues);
      if (event.kind !== 'race' && event.pastRace)
        fail('HISTORY_CONFLICT', 'An imported race must remain a race. Undo the import instead.');
      if (event.kind !== 'race' || raceEdition === null) delete event.raceEdition;
      else if (raceEdition) event.raceEdition = raceEdition;
      if (resultDesignation === null) delete event.resultDesignation;
      else if (resultDesignation) {
        const issue = resultIdentityProblem(event, resultDesignation);
        if (issue) fail('INVALID_STATE', issue);
        event.resultDesignation = resultDesignation;
      } else if (event.resultDesignation && resultIdentityProblem(event, event.resultDesignation))
        fail(
          'HISTORY_CONFLICT',
          'Remove the selected results source in Review before changing the race identity.',
        );
      if (priority === null || (priority === undefined && event.kind !== 'race'))
        delete event.priority;
      else if (priority !== undefined) event.priority = priority;
      if (event.kind !== 'race' && otherValues.raceType === undefined) delete event.raceType;
      break;
    }
    case 'event.delete': {
      get(state.events, command.id, command.expectedRevision);
      state.events = state.events.filter((item) => item.id !== command.id);
      state.racePlans = state.racePlans.filter((racePlan) => racePlan.eventId !== command.id);
      deleteRehearsalsWithoutRaceOrSession(state);
      deleteScenariosWithoutRace(state);
      state.raceLinks = state.raceLinks.filter((link) => link.eventId !== command.id);
      deleteReviewsWithoutRace(state);
      break;
    }
  }
}
