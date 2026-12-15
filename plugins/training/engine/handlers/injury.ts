import { MAX_INJURY_PROGRESS, injurySchema, type Command } from '@athlete-panel/contracts';
import { fail } from '../errors';
import { todayInTimeZone } from '../../dates';
import type { CommandContext } from '../context';

export function handleInjury(
  context: CommandContext,
  command: Extract<Command, { action: `injury.${string}` }>,
): void {
  const { state, createId, get } = context;
  switch (command.action) {
    case 'injury.create': {
      state.injuries.push(
        injurySchema.parse({ ...command.values, id: createId(command.values.id), revision: 1 }),
      );
      break;
    }
    case 'injury.update': {
      Object.assign(get(state.injuries, command.id, command.expectedRevision), command.values);
      break;
    }
    case 'injury.resolve':
    case 'injury.addProgress':
    case 'injury.updateProgress': {
      const injury = get(state.injuries, command.id, command.expectedRevision);
      const points = (injury.progress ??= []);
      const today = todayInTimeZone(state.profile?.timezone);
      if (command.action === 'injury.updateProgress') {
        const point = points.find((p) => p.id === command.progressId);
        if (!point) fail('NOT_FOUND', 'Progress update no longer exists.');
        Object.assign(point, command.values);
      } else {
        if (injury.endDate && !points.length)
          fail('INVALID_DATE', 'Reopen the original record before adding progress.');
        if (
          command.action === 'injury.resolve' &&
          (injury.endDate || command.values.date < (points.at(-1)?.date ?? injury.startDate))
        )
          fail('INVALID_DATE', 'Resolution must be the latest update on an open injury.');
        if (points.length >= MAX_INJURY_PROGRESS)
          fail(
            'PROGRESS_LIMIT',
            `This injury has reached ${MAX_INJURY_PROGRESS} updates. Edit an existing update to change its status.`,
          );
        points.push(
          command.action === 'injury.resolve'
            ? { ...command.values, status: 'resolved' }
            : command.values,
        );
      }
      if (points.some((p) => p.date > today || p.date < injury.startDate))
        fail('INVALID_DATE', 'Progress dates must fall between the start of the injury and today.');
      // Remember arrival order before sorting. A later correction can move
      // differently dated reports onto the same day, even across saves.
      const order = injury.progressEntryOrder ?? points.map((point) => point.id);
      if (order.length < points.length) order.push(points.at(-1)!.id);
      const rank = new Map(order.map((id, index) => [id, index]));
      points.sort((a, b) => a.date.localeCompare(b.date) || rank.get(a.id)! - rank.get(b.id)!);
      if (points.some((point, index) => point.id !== order[index]))
        injury.progressEntryOrder = order;
      else delete injury.progressEntryOrder;
      const latest = points.at(-1)!;
      injury.endDate = latest.status === 'resolved' ? latest.date : null;
      injurySchema.parse(injury);
      break;
    }
    case 'injury.delete': {
      get(state.injuries, command.id, command.expectedRevision);
      state.injuries = state.injuries.filter((item) => item.id !== command.id);
      break;
    }
  }
}
