import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { RestingHeartRateHrvFigure } from '../../plugins/charts/resting-heart-rate-hrv-figure';
import { TrainingLoadFigure } from '../../plugins/charts/training-load-figure';
import { chartsSummary } from '../../plugins/charts/summary';
import { nightsWorkspace, trainingLoadWorkspace } from '../fixtures/charts';

vi.mock('@athlete-panel/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@athlete-panel/ui')>()),
  useWorkspace: () => ({ data: trainingLoadWorkspace() }),
}));

const today = '2030-01-16';

it('describes a single possible resting heart rate minimum as one night', () => {
  const state = nightsWorkspace();
  const onlyMinimum = state.health.find(
    (record) => record.metric === 'restingHeartRateBpm' && record.localDate >= '2030-01-01',
  )!.localDate;
  state.health = state.health.map((record) =>
    record.metric === 'restingHeartRateBpm'
      ? {
          ...record,
          provenance: {
            ...record.provenance!,
            restingHeartRateMayBeMinimum: record.localDate === onlyMinimum,
          },
        }
      : record,
  );
  const summary = chartsSummary(state, {
    template: 'resting-heart-rate-hrv',
    weekStart: '2029-10-29',
    weeks: 12,
  });
  const html = renderToStaticMarkup(
    createElement(RestingHeartRateHrvFigure, { summary, today, loading: false }),
  );
  expect(html).toContain('On 1 night the resting heart rate is a possible daily minimum');
});

it('describes one day excluded from estimated load for missing duration', () => {
  const state = trainingLoadWorkspace();
  state.activities = state.activities
    .filter((activity) => activity.localDate === '2030-01-08')
    .map((activity) => ({ ...activity, durationSeconds: null }));
  const summary = chartsSummary(state, {
    template: 'estimated-training-load',
    weekStart: '2030-01-07',
    weeks: 1,
  });
  const html = renderToStaticMarkup(
    createElement(TrainingLoadFigure, { summary, today, loading: false }),
  );
  expect(html).toContain('1 day has a session without duration; it is left out of the averages.');
});
