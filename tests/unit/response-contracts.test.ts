import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  emptyWorkspace,
  workspaceEnvelopeSchema,
  parseWorkspaceEnvelope,
  parseOnboardingStatus,
  createPluginRequester,
  operationContracts,
  type MutationResponse,
  responseError,
} from '@athlete-panel/contracts';
import { initialOnboarding } from '../../packages/host/src/onboarding';
import { requiredRow, optionalRow } from '../../packages/host/src/rows';
import { AppError } from '../../packages/host/src/errors';
import { contractJson } from '../../packages/host/src/http';
const id = '00000000-0000-4000-8000-000000000001';
const envelope = () => ({
  state: emptyWorkspace(),
  hasWorkouts: false,
  pendingProposalsPage: { remaining: 0, nextBefore: null },
  agentArchives: {
    inactiveGrants: { remaining: 0, nextBefore: null },
    pastProposals: { remaining: 0, nextBefore: null },
  },
  plugins: [],
  proposals: [],
  grants: [],
  changes: [],
  jobs: [],
  garmin: {
    connected: false,
    paused: false,
    earliestDate: null,
    lastSync: null,
    lastError: null,
    status: 'Disabled',
    coverage: [],
  },
});
describe('public response boundaries', () => {
  it('accepts a legacy workspace and validates the build revision when supplied', () => {
    expect(parseWorkspaceEnvelope(envelope()).applicationVersion).toBeUndefined();
    for (const [kind, revision] of [
      ['commit', 'a'.repeat(64)],
      ['source', 'b'.repeat(40)],
      ['unknown', 'c'.repeat(40)],
    ]) {
      expect(
        workspaceEnvelopeSchema.safeParse({
          ...envelope(),
          applicationVersion: { version: '1.0.0', kind, revision },
        }).success,
      ).toBe(false);
    }
  });
  it.each([false, true])(
    'reads older responses when Garmin connection is %s and honors an explicit empty selection',
    (connected) => {
      const value = envelope();
      value.garmin.connected = connected;
      const status = {
        onboarding: initialOnboarding(),
        worker: null,
        garmin: { connected, paused: false, lastError: null },
      };
      const legacySources = { selected: connected ? ['garmin'] : [], appleHealth: null };
      expect(parseWorkspaceEnvelope(value)).toEqual({ ...value, activitySources: legacySources });
      expect(parseOnboardingStatus(status)).toEqual({ ...status, activitySources: legacySources });
      const empty = { selected: [], appleHealth: null };
      expect(parseWorkspaceEnvelope({ ...value, activitySources: empty }).activitySources).toEqual(
        empty,
      );
      expect(parseOnboardingStatus({ ...status, activitySources: empty }).activitySources).toEqual(
        empty,
      );
    },
  );
  it('rejects malformed collections, dates, stored entity payloads and operational fields', () => {
    expect(() => parseWorkspaceEnvelope({ ...envelope(), hasWorkouts: undefined })).toThrow();
    expect(() => parseWorkspaceEnvelope({ ...envelope(), agentArchives: undefined })).toThrow();
    expect(() => workspaceEnvelopeSchema.parse({ ...envelope(), proposals: [{}] })).toThrow();
    expect(() =>
      workspaceEnvelopeSchema.parse({
        ...envelope(),
        garmin: { ...envelope().garmin, checkedAt: 'yesterday' },
      }),
    ).toThrow();
    expect(() =>
      workspaceEnvelopeSchema.parse({
        ...envelope(),
        state: { ...emptyWorkspace(), plans: [{ id }] },
      }),
    ).toThrow();
    expect(() =>
      workspaceEnvelopeSchema.parse({
        ...envelope(),
        operational: [{ key: 'worker', value: { lastSeen: 123 } }],
      }),
    ).toThrow();
  });
  it('accepts typed numeric Garmin coverage and preserves compatible optional audit fields', () => {
    const value = {
      ...envelope(),
      changes: [
        {
          id,
          createdAt: '2026-10-27T00:00:00.000Z',
          summary: 'Synthetic',
          title: 'Synthetic',
          affectedCount: 0,
          undoneAt: null,
          undoable: false,
        },
      ],
      garmin: {
        ...envelope().garmin,
        coverage: [
          {
            stream: 'sleep',
            from: '2026-10-26',
            to: '2026-10-27',
            status: 'partial',
            records: 1,
            missingDays: 1,
            unknownMetrics: 2,
            error: null,
          },
        ],
      },
    };
    const parsed = workspaceEnvelopeSchema.parse(value);
    expect(parsed).toMatchObject(value);
    expect(parsed.garmin.coverage[0]).toMatchObject({ rejectedRecords: 0, diagnostics: [] });
  });
  it('validates known requests/results and leaves extension responses unknown', async () => {
    const request = createPluginRequester(async () => ({ id, changes: [] }));
    const result = request('training', 'undo', { id, idempotencyKey: id });
    expectTypeOf(result).toEqualTypeOf<Promise<MutationResponse>>();
    await expect(result).resolves.toEqual({ id, changes: [] });
    const extension = request('personal-feature', 'read', {});
    expectTypeOf(extension).toEqualTypeOf<Promise<unknown>>();
    await expect(
      createPluginRequester(async () => ({ bad: true }))('training', 'undo', {
        id,
        idempotencyKey: id,
      }),
    ).rejects.toThrow();
    expect(() =>
      operationContracts.training.undo.input.parse({ id: 'invalid', idempotencyKey: id }),
    ).toThrow();
    expect(
      operationContracts.garmin.configure.input.parse({
        key: 'synthetic-key',
        earliestDate: '2026-01-01',
      }).earliestDate,
    ).toBe('2026-01-01');
  });
  it('returns server contract failures as internal errors without leaking stored values', () => {
    expect(() => contractJson(workspaceEnvelopeSchema, { secret: 'synthetic' })).toThrowError(
      expect.objectContaining({ code: 'invalid_response', status: 500 }),
    );
    expect(
      responseError(
        { error: { message: 'Invalid', details: [{ message: 'Choose a date' }] } },
        'Fallback',
      ),
    ).toBe('Invalid Choose a date');
    expect(responseError(null, 'Fallback')).toBe('Fallback');
  });
});
describe('row cardinality', () => {
  it('distinguishes absence, required rows and invalid duplicate results', () => {
    expect(optionalRow([])).toBeUndefined();
    expect(requiredRow([{ id }])).toEqual({ id });
    const error = new AppError('not_found', 'Missing', 404);
    expect(() => requiredRow([], error)).toThrow(error);
    expect(() => optionalRow([{ id }, { id }])).toThrowError(
      expect.objectContaining({ code: 'unexpected_rows', status: 500 }),
    );
  });
});
describe('proposal review request', () => {
  const digest = 'a'.repeat(64);
  const { review, apply } = operationContracts['agent-bridge'];
  it('takes the week start the dialog sends on review only, as 0 or 1', () => {
    expect(review.input.parse({ id, digest })).toEqual({ id, digest });
    expect(review.input.parse({ id, digest, weekStartsOn: 0 })).toEqual({
      id,
      digest,
      weekStartsOn: 0,
    });
    expect(() => review.input.parse({ id, digest, weekStartsOn: 2 })).toThrow();
    expect(() => apply.input.parse({ id, digest, idempotencyKey: id, weekStartsOn: 1 })).toThrow();
  });
});
