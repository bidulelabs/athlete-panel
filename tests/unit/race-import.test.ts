import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  raceImportCheckSchema,
  raceImportStatusQuerySchema,
  raceImportPreviewSchema,
  raceImportSubmitSchema,
} from '@athlete-panel/contracts';
const ref = randomUUID();
const row = {
  ref,
  create: { date: '2024-01-21', title: 'Winter trail', draftRef: ref, raceType: 'trail' },
  evidence: 'Owner confirmed this start',
};
const candidate = { ...row, link: { activityId: randomUUID(), route: 'provider' } };
it('keeps prospective IDs, non-race instructions, unsafe evidence and owner controls out of the agent contract', () => {
  const parsed = (r: unknown) => raceImportCheckSchema.safeParse({ rows: [r] }).success;
  expect(parsed(candidate)).toBe(true);
  expect(parsed({ ...row, raceId: randomUUID() })).toBe(false);
  expect(parsed({ ...row, ref: randomUUID() })).toBe(false);
  expect(
    parsed({
      ...row,
      create: { ...row.create, sourceUrl: 'https://timing.example.test/1?token=redacted' },
    }),
  ).toBe(false);
  expect(parsed({ ...row, action: 'workout.update' })).toBe(false);
  expect(parsed({ ...row, selected: true })).toBe(false);
  expect(parsed({ ...row, result: { source: 'owner', values: {} } })).toBe(false);
  expect(
    parsed({
      ...row,
      result: { source: 'owner', values: { officialSeconds: 900 }, confirmFacts: true },
    }),
  ).toBe(false);
  expect(parsed({ ...row, link: { ...candidate.link, route: 'manual' } })).toBe(false);
  expect(raceImportCheckSchema.safeParse({ rows: [row, row] }).success).toBe(false);
  expect(
    raceImportSubmitSchema.safeParse({
      rows: [row],
      summary: 'Only review',
      idempotencyKey: randomUUID(),
      contextDigest: 'e'.repeat(64),
      selected: [row],
    }).success,
  ).toBe(false);
});
it('requires explicit owner choices, bounded pages and at most one action set per reference', () => {
  const choice = {
    ref,
    confirmIdentity: false,
    confirmFacts: false,
    includeTrack: false,
    keepFields: [],
    replaceFields: [],
  };
  const target = { id: randomUUID(), digest: 'd'.repeat(64), contextDigest: 'c'.repeat(64) };
  const accepts = (selected: unknown[]) =>
    raceImportPreviewSchema.safeParse({ ...target, selected }).success;
  expect(accepts([choice])).toBe(true);
  expect(accepts([])).toBe(false);
  expect(accepts([choice, choice])).toBe(false);
  expect(accepts([{ ...choice, replaceFields: ['officialSeconds', 'officialSeconds'] }])).toBe(
    false,
  );
  expect(accepts([{ ...choice, keepFields: ['privateNote'] }])).toBe(false);
  expect(accepts([{ ...choice, confirmFacts: undefined }])).toBe(false);
  expect(raceImportStatusQuerySchema.safeParse({ proposalId: target.id, page: 6 }).success).toBe(
    true,
  );
  expect(raceImportStatusQuerySchema.safeParse({ proposalId: target.id, page: 7 }).success).toBe(
    false,
  );
});
