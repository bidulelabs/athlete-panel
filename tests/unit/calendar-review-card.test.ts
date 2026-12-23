import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { workoutSchema } from '@athlete-panel/contracts';
import { ReviewCard } from '../../plugins/calendar/cards';
import { reviewWorkout } from '../../plugins/training/public/shared';
import { calendarId } from '../fixtures/calendar';

it('draws a planned workout outside the workspace, as the offline calendar does', () => {
  const workout = workoutSchema.parse({
    id: calendarId(310),
    revision: 1,
    title: 'Synthetic offline run',
    sport: 'running',
    schedule: { kind: 'independent', date: '2030-01-10' },
  });
  const html = renderToStaticMarkup(
    createElement(ReviewCard, {
      workout: reviewWorkout(workout),
      plannedDate: '2030-01-10',
      onClick: () => undefined,
    }),
  );
  expect(html).toContain('Synthetic offline run');
});
