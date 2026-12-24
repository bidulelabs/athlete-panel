import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  emptyRaceReviewFields,
  resultDesignationSchema,
  eventSchema,
  raceHistoryGrantSchema,
  raceReviewSchema,
  raceResultCommandSchema,
  resultSummarySchema,
  safeResultsUrl,
  type ResultDesignation,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import {
  resultProblem,
  resultSummary,
  sourceProblem,
  resultDiscrepancies,
  evidenceForChange,
  currentEvidence,
} from '../../plugins/training/public/shared';
import { ResultChanges } from '../../plugins/race-analysis/result-changes';
import {
  ProposalRaceResult,
  raceResultDiff,
} from '../../plugins/agent-bridge/proposal-race-result';
const identity: ResultDesignation = {
  kind: 'organizer',
  provider: 'River Run',
  url: 'https://example.test/2024/415',
  eventName: 'River 20',
  date: '2024-06-08',
  variant: 'Loop',
  editionRef: '2024',
  runnerRef: '415',
};
const source = { ...identity, checkedOn: '2024-06-09' };
const review = raceReviewSchema.parse({
  ...emptyRaceReviewFields,
  id: randomUUID(),
  revision: 1,
  timezone: 'UTC',
  raceDate: identity.date,
  eventId: randomUUID(),
  planned: null,
  outcome: 'finished',
  categoryRank: 7,
  categoryFieldSize: 92,
});
const patch = { action: 'raceResult.patch', source, raceId: review.eventId };
it('keeps unlabelled legacy categories, explicit zeros and 26-hour finishes without inventing fields', () => {
  const values = {
    officialSeconds: 93787,
    genderLabel: 'Men',
    genderRank: 39,
    genderFieldSize: 410,
    overallRank: 48,
    overallFieldSize: 600,
    starters: 630,
    finishers: 600,
    winnerGapSeconds: 0,
  };
  const merged = raceReviewSchema.parse({
    ...review,
    ...values,
    resultEvidence: evidenceForChange(review, values, source),
  });
  expect(resultProblem(merged)).toBeNull();
  const summary = resultSummarySchema.parse(resultSummary(merged, true, identity));
  expect(summary).toMatchObject({
    ...values,
    categoryLabel: null,
    categoryRank: 7,
    categoryFieldSize: 92,
    raceScore: null,
    dnfs: null,
  });
  expect(summary.evidence).toMatchObject([
    { source, values },
    { status: 'legacy', values: { categoryRank: 7, categoryFieldSize: 92 } },
  ]);
  expect(summary.discrepancies).toEqual(['Incomplete totals. Missing counts remain unknown.']);
  expect(resultDiscrepancies({ starters: 630, finishers: 600, dnfs: 32 })).toHaveLength(1);
  const old = resultSummary(merged);
  expect(old.categoryRank).toBe(7);
  expect(old).not.toHaveProperty('genderRank');
  expect(old).not.toHaveProperty('designation');
  expect(old).not.toHaveProperty('evidence');
});
it('rejects invalid denominators, nonpositive ranks, hidden readings and placing without a finish', () => {
  for (const [rank, size] of [
    ['categoryRank', 'categoryFieldSize'],
    ['genderRank', 'genderFieldSize'],
    ['overallRank', 'overallFieldSize'],
  ] as const) {
    expect(resultProblem({ outcome: 'finished', [rank]: 93, [size]: 92 })?.field).toBe(rank);
    expect(resultProblem({ outcome: 'didNotStart', [rank]: 93 })?.field).toBe(rank);
    expect(resultProblem({ outcome: 'finished', [rank]: 2 })).toBeNull();
    expect(raceResultCommandSchema.safeParse({ ...patch, values: { [rank]: 0 } }).success).toBe(
      false,
    );
  }
  expect(
    raceResultCommandSchema.safeParse({
      ...patch,
      values: { raceScore: 0, genderRank: 1, winnerGapSeconds: 0 },
    }).success,
  ).toBe(true);
  for (const values of [
    { profileIndex: 711 },
    { genderLabel: '<script>run()</script>' },
    { runnerName: 'A second runner' },
    { dnfs: -1 },
  ]) {
    expect(raceResultCommandSchema.safeParse({ ...patch, values }).success).toBe(false);
  }
  expect(
    raceHistoryGrantSchema.safeParse({
      read: true,
      from: identity.date,
      to: identity.date,
      raceIds: 'all',
      raceResults: { read: true, published: true },
    }).success,
  ).toBe(false);
});
it('accepts imported race labels at their limit without weakening the runner ID or race boundary', () => {
  const full = 'tr 7 / Loop #1: Étoile'.padEnd(120, 'A');
  const selected = { ...identity, variant: full, editionRef: full };
  expect(resultDesignationSchema.parse(selected)).toEqual(selected);
  for (const change of [
    { variant: full + 'X' },
    { editionRef: full + 'X' },
    { runnerRef: 'tr 7' },
    { runnerRef: 'x'.repeat(81) },
  ]) {
    expect(resultDesignationSchema.safeParse({ ...selected, ...change }).success).toBe(false);
  }
  const event = {
    id: randomUUID(),
    revision: 1,
    date: identity.date,
    title: identity.eventName,
    resultDesignation: selected,
  };
  expect(eventSchema.safeParse({ ...event, kind: 'race' }).success).toBe(true);
  for (const kind of ['goal', 'other'])
    expect(eventSchema.safeParse({ ...event, kind }).success).toBe(false);
});
it('requires a selected competitor for the exact edition, course variant and source', () => {
  const race: TrainingEvent = {
    id: randomUUID(),
    revision: 1,
    title: identity.eventName,
    date: identity.date,
    kind: 'race',
    notes: '',
    pastRace: { draftRef: randomUUID(), variant: 'Loop', editionId: '2024' },
  };
  const check = (incoming: typeof source) => sourceProblem(race, identity, incoming, '2024-07-01');
  expect(check(source)).toBeNull();
  for (const key of [
    'runnerRef',
    'editionRef',
    'variant',
    'provider',
    'kind',
    'date',
    'eventName',
    'checkedOn',
    'url',
  ]) {
    expect(check({ ...source, [key]: '2099-12-31' })).toBeTruthy();
  }
  expect(sourceProblem(race, undefined, source, '2024-07-01')).toBeTruthy();
  for (const key of ['runnerRef', 'variant']) {
    expect(
      raceResultCommandSchema.safeParse({
        ...patch,
        source: { ...source, [key]: '' },
        values: { genderRank: 1 },
      }).success,
    ).toBe(false);
  }
});
it('records a change of source even at equal times and removes superseded associations on clear', () => {
  const first = { ...review, officialSeconds: 5990 };
  const second = {
    ...first,
    revision: 2,
    resultEvidence: evidenceForChange(first, { officialSeconds: 5990 }, source),
  };
  expect(raceResultDiff(first, second).fields).toEqual(['officialSeconds']);
  expect(currentEvidence(second)[0]).toMatchObject({ source, values: { officialSeconds: 5990 } });
  const cleared = {
    ...second,
    revision: 3,
    officialSeconds: null,
    resultEvidence: evidenceForChange(second, { officialSeconds: null }),
  };
  expect(JSON.stringify(currentEvidence(cleared))).not.toContain('5990');
  expect(cleared.resultEvidence).toHaveLength(3);
});
it.each([
  'javascript:alert(1)',
  'https://user:pass@example.test/race',
  'https://results.test?token=private',
  'http://127.0.0.1:8080/results',
  'https://localhost/races',
  'https://example.test/r#key',
  'https://results.test/%3Ftoken%3Dyes',
  'https://results.test/?utm=x',
  'https://example.test/secret/42',
])('refuses private or non-public results links %s', (url) => {
  expect(safeResultsUrl(url)).toBeNull();
  expect(raceResultCommandSchema.safeParse({ ...patch, values: { resultsUrl: url } }).success).toBe(
    false,
  );
  expect(
    raceResultCommandSchema.safeParse({
      ...patch,
      values: { genderLabel: 'Men' },
      source: { ...source, url },
    }).success,
  ).toBe(false);
});
it('makes the before and after attribution explicit for an unchanged time', () => {
  const values = { officialSeconds: 5990 };
  const earlier = {
    ...source,
    provider: 'Event book',
    editionRef: 'Old',
    runnerRef: '56',
    checkedOn: '2024-06-08',
  };
  const before = {
    ...review,
    ...values,
    resultEvidence: evidenceForChange(review, values, earlier),
  };
  const after = {
    ...before,
    revision: 3,
    resultEvidence: evidenceForChange(before, values, source),
  };
  const direct = renderToStaticMarkup(
    createElement(ResultChanges, {
      review: before,
      preview: {
        source: { ...source, provider: earlier.provider },
        edited: after,
        keys: ['officialSeconds'],
      },
    }),
  );
  expect(direct).toContain('Keep 1:39:50');
  expect(direct).toContain('Use 1:39:50');
  expect(direct).toContain('Edition Old · Runner 56 · Checked 2024-06-08');
  expect(direct).toContain('Edition 2024 · Runner 415 · Checked 2024-06-09');
  const html = renderToStaticMarkup(
    createElement(ProposalRaceResult, { before, after, title: 'River', raceAnalysisEnabled: true }),
  );
  for (const label of [
    'Source only',
    '1:39:50 stays unchanged',
    'Event book',
    'River Run',
    'Runner 56',
    'Runner 415',
    'Old',
    'Checked 2024-06-08',
    'Checked 2024-06-09',
  ])
    expect(html).toContain(label);
});

it('shows a withheld link in the owner diff without mistaking it for a clear', () => {
  for (const side of ['before', 'after'] as const) {
    const hiddenLinks = { [side]: true as const };
    const diff = raceResultDiff(review, review, hiddenLinks);
    expect(diff.fields).toEqual(['resultsUrl']);
    expect(diff.confirmation.includes('clearing')).toBe(side === 'before');
    const html = renderToStaticMarkup(
      createElement(ProposalRaceResult, {
        before: review,
        after: review,
        title: 'River',
        raceAnalysisEnabled: true,
        hiddenLinks,
      }),
    );
    expect(html).toContain(side === 'before' ? 'Hidden link → Clear' : 'Empty → Hidden link');
  }
});
