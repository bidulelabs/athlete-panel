import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { emptyRaceReviewFields, raceReviewSchema } from '@athlete-panel/contracts';
import {
  ProposalRaceResult,
  raceResultDiff,
} from '../../plugins/agent-bridge/proposal-race-result';

it('keeps interval evidence readable without linking to a disabled Race analysis page', () => {
  const after = raceReviewSchema.parse({
    ...emptyRaceReviewFields,
    id: randomUUID(),
    revision: 1,
    timezone: 'UTC',
    raceDate: '2024-06-02',
    eventId: randomUUID(),
    planned: null,
    activity: null,
    lessons: [
      {
        id: randomUUID(),
        text: 'Keep the opening pace.',
        kind: 'repeat',
        evidence: {
          stamp: { key: 'b'.repeat(64), version: 1, recordingRevision: 3 },
          interval: { axis: 'meters', from: 2000, to: 5000 },
        },
      },
    ],
  });
  const render = (raceAnalysisEnabled: boolean) =>
    renderToStaticMarkup(
      createElement(ProposalRaceResult, {
        before: null,
        after,
        title: 'Synthetic race',
        raceAnalysisEnabled,
      }),
    );
  const disabled = render(false);
  expect(disabled).toContain('2000–5000 m · recording revision 3');
  expect(disabled).not.toContain('href=');
  const enabled = render(true);
  expect(enabled).toContain('Create a race review.');
  expect(enabled).toContain('The official result stays unchanged.');
  expect(enabled).not.toContain('Create a result');
  expect(enabled).toContain('href="/races?race=' + after.eventId + '&amp;tab=analysis');
  expect(enabled).toContain('Inspect 2000–5000 m · recording revision 3');
});

it('shows a cleared result field alongside a new lesson on an existing review', () => {
  const before = raceReviewSchema.parse({
    ...emptyRaceReviewFields,
    id: randomUUID(),
    revision: 1,
    timezone: 'UTC',
    raceDate: '2024-06-02',
    eventId: randomUUID(),
    planned: null,
    outcome: 'finished',
    officialSeconds: 6128,
    lessons: [{ id: randomUUID(), kind: 'repeat', text: 'Already saved' }],
  });
  expect(raceResultDiff(before, { ...before, officialSeconds: null }).confirmation).toBe(
    'I confirm the official facts. I approve clearing the indicated fields.',
  );
  expect(raceResultDiff(before, { ...before, officialSeconds: 6400 }).confirmation).toBe(
    'I confirm the official facts.',
  );
  const html = renderToStaticMarkup(
    createElement(ProposalRaceResult, {
      before,
      after: {
        ...before,
        revision: 2,
        officialSeconds: null,
        lessons: [...before.lessons, { id: randomUUID(), kind: 'change', text: 'New lesson' }],
      },
      title: 'Synthetic race',
      raceAnalysisEnabled: true,
    }),
  );
  expect(html).toContain('1:42:08 → Clear');
  expect(html).toContain('New lesson');
  expect(html).not.toContain('Already saved');
  expect(html).not.toContain('The official result stays unchanged.');
});
