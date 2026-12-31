import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPluginRequester,
  grantSummarySchema,
  planSchema,
  workoutSchema,
  type PluginInfo,
  type PluginRequest,
  type ProposalDetails,
  type WorkspaceEnvelope,
} from '@athlete-panel/contracts';
import { MarkdownContent, PublicDemoContext } from '../../packages/ui/src/markdown-content';
import { UiProvider } from '../../packages/ui/src/provider';
import { OperationalStatus } from '../../packages/ui/src/workspace';

const workoutId = '00000000-0000-4000-8000-000000000010';
const proposalId = '00000000-0000-4000-8000-000000000020';
const grantId = '00000000-0000-4000-8000-000000000030';
const planId = '00000000-0000-4000-8000-000000000040';
const sampleTimestamp = '2026-10-25T10:00:00.000Z';

type TestEnvelope = WorkspaceEnvelope & {
  activitySources: NonNullable<WorkspaceEnvelope['activitySources']>;
};

const pluginFixture = (id: string, name: string): PluginInfo => ({
  id,
  name,
  description: `${name} import`,
  version: '1.0.0',
  enabled: true,
  desiredEnabled: true,
  category: 'data-integration',
  sports: [],
  activation: 'deployment',
  stagedEnabled: null,
  required: false,
  dependencies: [],
  pending: false,
});

function makeState(): WorkspaceEnvelope['state'] {
  const workout = workoutSchema.parse({
    id: workoutId,
    revision: 1,
    title: 'Threshold intervals',
    sport: 'cycling',
    schedule: { kind: 'independent', date: '2026-10-28' },
    durationSeconds: 3600,
  });
  const plan = planSchema.parse({ id: planId, revision: 1, title: 'Build foundation' });
  return {
    profile: {
      id: 'owner',
      revision: 1,
      displayName: 'Alex Morgan',
      timezone: 'Europe/Paris',
      units: 'metric',
      language: 'en',
      weekStartsOnPreference: 'monday',
      goals: '',
      ftpWatts: 250,
      restingHeartRateBpm: 49,
      maxHeartRateBpm: 188,
      heartRateZones: { cycling: [], running: [] },
      weeklyAvailability: {
        monday: 3600,
        tuesday: 3600,
        wednesday: 3600,
        thursday: 3600,
        friday: 3600,
        saturday: 7200,
        sunday: 7200,
      },
    },
    plans: [plan],
    workouts: [workout],
    notes: [],
    events: [],
    periods: [],
    racePlans: [],
    rehearsals: [],
    raceScenarios: [],
    conditions: [],
    objectiveReports: [],
    objectives: [],
    benchmarks: [],
    raceLinks: [],
    raceReviews: [],
    injuries: [],
    activities: [],
    health: [],
  };
}

function makeEnvelope(overrides: Partial<WorkspaceEnvelope> = {}): TestEnvelope {
  const activitySources: NonNullable<WorkspaceEnvelope['activitySources']> = {
    selected: [],
    appleHealth: null,
  };
  return {
    state: makeState(),
    hasWorkouts: true,
    onboarding: {
      version: 1,
      status: 'existing-owner',
      step: 1,
      revision: 1,
      updatedAt: sampleTimestamp,
      completedAt: null,
    },
    plugins: [pluginFixture('garmin', 'Garmin'), pluginFixture('apple-health', 'Apple Health')],
    garmin: {
      connected: false,
      verified: false,
      paused: false,
      lastError: null,
      lastErrorCode: null,
      earliestDate: null,
      lastSync: null,
      status: 'Not connected',
      coverage: [],
      currentJob: null,
    },
    proposals: [
      {
        id: proposalId,
        status: 'pending',
        digest: 'digest-sample',
        createdAt: sampleTimestamp,
        summary: 'Ease mid-week threshold intervals after high load.',
        warnings: [],
        affectedCount: 1,
        dateBounds: { from: '2026-10-28', to: '2026-10-28' },
      },
    ],
    grants: [
      grantSummarySchema.parse({
        id: grantId,
        label: 'Sample Coach Agent',
        role: 'Full coaching',
        expiresAt: '2099-10-30T10:00:00.000Z',
        revoked: false,
        version: 2,
        history: null,
        planning: {
          from: '2026-10-25',
          to: '2026-11-08',
          includeNotes: false,
          allowEventCreation: false,
          allowPhaseChanges: false,
          allowStrengthLogs: false,
          allowWorkoutLogs: false,
        },
      }),
    ],
    pendingProposalsPage: { remaining: 0, nextBefore: null },
    agentArchives: {
      pastProposals: { remaining: 0, nextBefore: null },
      inactiveGrants: { remaining: 0, nextBefore: null },
    },
    changes: [],
    jobs: [],
    operational: [],
    ...overrides,
    activitySources: overrides.activitySources ?? activitySources,
  };
}

const noopRequest: PluginRequest = createPluginRequester(async () => ({}));
const noopRefresh = async () => {};

const workspaceMock = {
  publicDemo: false,
  envelope: makeEnvelope(),
  data: makeEnvelope().state,
  weekStartsOn: 1 as 0 | 1,
  path: '/settings',
  request: noopRequest,
  requestWithTimeout: () => noopRequest,
  refresh: noopRefresh,
  navigate: vi.fn(),
};

vi.mock('@athlete-panel/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@athlete-panel/ui')>()),
  useWorkspace: () => workspaceMock,
}));

const { OnboardingDialog } = await import('../../plugins/athlete/onboarding-client');
const { SettingsDirectory } = await import('../../plugins/athlete/settings-directory');
const { ActivitySourceOptions } = await import('../../plugins/athlete/activity-sources-client');
const { default: GarminPage } = await import('../../plugins/garmin/client');
const { default: AgentBridgePage } = await import('../../plugins/agent-bridge/client');
const { ProposalDialog } = await import('../../plugins/agent-bridge/proposal-dialog');
const { ConnectedAgents } = await import('../../plugins/agent-bridge/connections-list');

function makeProposalDetails(): ProposalDetails {
  const before = workspaceMock.data.workouts[0]!;
  return {
    id: proposalId,
    status: 'pending',
    digest: 'digest-sample',
    createdAt: sampleTimestamp,
    summary: 'Ease mid-week threshold intervals after high load.',
    warnings: [],
    changes: [
      {
        entity: 'workout',
        id: before.id,
        before,
        after: { ...before, revision: 2, title: 'Aerobic tempo ride', durationSeconds: 2700 },
        beforeEffectiveDate: '2026-10-28',
        afterEffectiveDate: '2026-10-28',
      },
    ],
  };
}

const renderInUi = (node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(UiProvider, null, node));

describe('MarkdownContent public demo link neutralization', () => {
  it('renders https, http, protocol-relative and mailto links as plain text when publicDemo is true', () => {
    const source = [
      '[Phish site](https://evil.example/login)',
      'http://evil.example/bare',
      '[Proto](//evil.example/path)',
      '[Email coach](mailto:coach@evil.example)',
      'plain@evil.example',
      '[**Bold link**](https://evil.example/bold)',
    ].join('\n\n');
    const html = renderToStaticMarkup(createElement(MarkdownContent, { source, publicDemo: true }));
    expect(html).not.toMatch(/<a\b/);
    expect(html).toContain('<span>Phish site (https://evil.example/login)</span>');
    expect(html).toContain('<span>http://evil.example/bare</span>');
    expect(html).not.toContain('(http://evil.example/bare)');
    expect(html).toContain('<span>Proto (//evil.example/path)</span>');
    expect(html).toContain('<span>Email coach (mailto:coach@evil.example)</span>');
    expect(html).toContain('<span>plain@evil.example</span>');
    expect(html).not.toContain('(mailto:plain@evil.example)');
    expect(html).toContain('<span><strong>Bold link</strong> (https://evil.example/bold)</span>');
  });

  it('preserves in-page footnote anchors when publicDemo is true', () => {
    const source =
      'Race pacing note[^1] and [external](https://example.com).\n\n[^1]: Hold steady.';
    const html = renderToStaticMarkup(createElement(MarkdownContent, { source, publicDemo: true }));
    expect(html).toMatch(/<a[^>]+href="#[^"]+"/);
    expect(html).not.toContain('href="https://example.com"');
    expect(html).toContain('<span>external (https://example.com)</span>');
  });

  it('reads PublicDemoContext and allows an explicit prop override', () => {
    const source = '[Route](https://example.com/route)';
    const viaContext = renderToStaticMarkup(
      createElement(
        PublicDemoContext.Provider,
        { value: true },
        createElement(MarkdownContent, { source }),
      ),
    );
    expect(viaContext).not.toMatch(/<a\b/);
    expect(viaContext).toContain('<span>Route (https://example.com/route)</span>');

    const overridden = renderToStaticMarkup(
      createElement(
        PublicDemoContext.Provider,
        { value: true },
        createElement(MarkdownContent, { source, publicDemo: false }),
      ),
    );
    expect(overridden).toContain(
      'href="https://example.com/route" target="_blank" rel="noopener noreferrer"',
    );
  });

  it('preserves external links and mailto links when publicDemo is false', () => {
    const source = '[Route](https://example.com) and [Email](mailto:a@example.com)';
    const html = renderToStaticMarkup(
      createElement(MarkdownContent, { source, publicDemo: false }),
    );
    expect(html).toContain('href="https://example.com" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('href="mailto:a@example.com"');
  });
});

describe('OperationalStatus in public demo mode', () => {
  const failingOperational: WorkspaceEnvelope['operational'] = [
    { key: 'worker', value: { state: 'failed', lastSeen: '2020-01-01T00:00:00.000Z' } },
    { key: 'backupAttempt', value: { state: 'failed' } },
    {
      key: 'schema',
      value: [{ pluginId: 'host', name: '001-host.sql', appliedAt: sampleTimestamp }],
    },
  ];

  it('suppresses false worker and backup failure warnings when publicDemo is true', () => {
    const html = renderToStaticMarkup(
      createElement(OperationalStatus, { operational: failingOperational, publicDemo: true }),
    );
    expect(html).toContain('Disabled in public demo');
    expect(html).toContain('Shared public demo');
    expect(html).toContain('1 applied migrations');
    expect(html).not.toContain('The worker has stopped or failed');
    expect(html).not.toContain('Check the backup service');
    expect(html).not.toContain('role="status"');
  });

  it('inherits PublicDemoContext when publicDemo prop is omitted', () => {
    const html = renderToStaticMarkup(
      createElement(
        PublicDemoContext.Provider,
        { value: true },
        createElement(OperationalStatus, { operational: failingOperational, fullPage: true }),
      ),
    );
    expect(html).toContain('Application version');
    expect(html).not.toContain('Recovery help');
    expect(html).toContain('Disabled in public demo');
    expect(html).not.toContain('The worker has stopped or failed');
    expect(html).not.toContain('Check the backup service');
  });

  it('preserves worker and backup failure warning banners when publicDemo is false', () => {
    const html = renderToStaticMarkup(
      createElement(OperationalStatus, { operational: failingOperational, publicDemo: false }),
    );
    expect(html).toContain('Visible only to the owner');
    expect(html).toContain('The worker has stopped or failed');
    expect(html).toContain('Check the backup service');
    expect(html).not.toContain('Disabled in public demo');
  });
});

describe('Public demo UI restrictions for athlete and garmin', () => {
  beforeEach(() => {
    const env = makeEnvelope();
    workspaceMock.publicDemo = false;
    workspaceMock.envelope = env;
    workspaceMock.data = env.state;
    workspaceMock.navigate.mockReset();
  });

  it('hides onboarding resume/dialog and disables activity source addition in publicDemo mode', () => {
    workspaceMock.publicDemo = true;
    workspaceMock.envelope = makeEnvelope({
      onboarding: {
        version: 1,
        status: 'pending',
        step: 1,
        revision: 1,
        updatedAt: sampleTimestamp,
        completedAt: null,
      },
    });
    expect(renderInUi(createElement(SettingsDirectory))).not.toContain('Welcome setup');
    expect(renderInUi(createElement(OnboardingDialog))).toBe('');

    const sourcesDemo = renderInUi(createElement(ActivitySourceOptions));
    expect(sourcesDemo).toContain('Adding or configuring activity sources is disabled');
    for (const name of ['Garmin', 'Apple Health']) {
      const tag = sourcesDemo.match(
        new RegExp(`<button[^>]*aria-label="Set up ${name}"[^>]*>`),
      )?.[0];
      expect(tag).toBeDefined();
      expect(tag).toContain('disabled=""');
    }

    workspaceMock.publicDemo = false;
    workspaceMock.envelope = makeEnvelope({
      onboarding: {
        version: 1,
        status: 'existing-owner',
        step: 1,
        revision: 1,
        updatedAt: sampleTimestamp,
        completedAt: null,
      },
    });
    expect(renderInUi(createElement(SettingsDirectory))).toContain('Start setup');
    const sourcesPrivate = renderInUi(createElement(ActivitySourceOptions));
    expect(sourcesPrivate).not.toContain('Adding or configuring activity sources is disabled');
    for (const name of ['Garmin', 'Apple Health']) {
      const tag = sourcesPrivate.match(
        new RegExp(`<button[^>]*aria-label="Set up ${name}"[^>]*>`),
      )?.[0];
      expect(tag).toBeDefined();
      expect(tag).not.toContain('disabled=""');
    }
  });

  it('suppresses false worker warnings and disables mutations on GarminPage in publicDemo mode', () => {
    workspaceMock.envelope = makeEnvelope({
      garmin: {
        connected: true,
        verified: true,
        paused: false,
        lastError: null,
        lastErrorCode: null,
        earliestDate: '2026-01-01',
        lastSync: sampleTimestamp,
        status: 'Connected',
        coverage: [],
        currentJob: {
          id: 'job-1',
          kind: 'garmin-recent',
          status: 'queued',
          progress: 'Queued',
          nextRunAt: null,
          retrying: false,
        },
      },
      operational: [],
    });
    workspaceMock.publicDemo = true;
    const demoHtml = renderInUi(createElement(GarminPage));
    expect(demoHtml).toContain('shared public demo');
    expect(demoHtml).not.toContain('waiting for the background worker');
    expect(demoHtml).toMatch(/<button[^>]*\bdisabled=""[^>]*>.*Sync latest data<\/button>/);
    expect(demoHtml).toMatch(/<button[^>]*\bdisabled=""[^>]*>Refresh date range<\/button>/);
    expect(demoHtml).toMatch(/<button[^>]*\bdisabled=""[^>]*>.*Pause<\/button>/);
    expect(demoHtml).toMatch(/<button[^>]*\bdisabled=""[^>]*>Replace API key<\/button>/);
    expect(demoHtml).toMatch(/<button[^>]*\bdisabled=""[^>]*>.*Disconnect<\/button>/);

    workspaceMock.publicDemo = false;
    expect(renderInUi(createElement(GarminPage))).toContain('Check App status in Plugins.');
    const athlete = pluginFixture('athlete', 'Athlete');
    workspaceMock.envelope.plugins.push(athlete);
    expect(renderInUi(createElement(GarminPage))).toContain('Check App status in Settings.');
    athlete.enabled = false;
    expect(renderInUi(createElement(GarminPage))).toContain('Check App status in Plugins.');

    workspaceMock.envelope = makeEnvelope();
    workspaceMock.publicDemo = true;
    expect(renderInUi(createElement(GarminPage))).toMatch(
      /<button[^>]*\bdisabled=""[^>]*>Connect Garmin<\/button>/,
    );
  });
});

describe('Public demo UI restrictions for agent-bridge', () => {
  beforeEach(() => {
    const env = makeEnvelope();
    workspaceMock.publicDemo = false;
    workspaceMock.envelope = env;
    workspaceMock.data = env.state;
    workspaceMock.navigate.mockReset();
  });

  it('allows a new agent connection and keeps the seeded proposal and grant read-only', () => {
    workspaceMock.publicDemo = true;
    workspaceMock.envelope.proposals[0]!.demoSample = true;
    workspaceMock.envelope.grants[0]!.demoSample = true;
    const pageHtml = renderInUi(
      createElement(AgentBridgePage, {
        data: workspaceMock.data,
        refresh: workspaceMock.refresh,
        request: workspaceMock.request,
      }),
    );
    expect(pageHtml).toContain('Ease mid-week threshold intervals after high load.');
    expect(pageHtml).toMatch(
      /<button(?![^>]*\bdisabled="")[^>]*>[^<]*(?:<svg[\s\S]*?<\/svg>)?Review<\/button>/,
    );
    expect(pageHtml).toMatch(
      /<button(?![^>]*\bdisabled="")[^>]*>[^<]*(?:<svg[\s\S]*?<\/svg>)?Connect an agent<\/button>/,
    );

    expect(pageHtml).not.toContain('Select all');
    const dialogHtml = renderInUi(
      createElement(ProposalDialog, {
        onDecision: vi.fn(),
        proposal: { ...makeProposalDetails(), demoSample: true },
        onClose: vi.fn(),
        onApplied: vi.fn(),
      }),
    );
    expect(dialogHtml).toContain('Ease mid-week threshold intervals after high load.');
    // Static rendering covers the state before the client receives its review.
    expect(dialogHtml).toContain('Checking proposal and current context…');
    expect(dialogHtml).not.toContain('Aerobic tempo ride');
    expect(dialogHtml).toContain('This sample proposal is read-only');
    expect(dialogHtml).toMatch(/<button[^>]*\bdisabled=""[^>]*>Reject proposal<\/button>/);
    expect(dialogHtml).toMatch(
      /<button[^>]*\bdisabled=""[^>]*>[^<]*(?:<svg[\s\S]*?<\/svg>)?Apply all 1 change<\/button>/,
    );
    expect(dialogHtml).toMatch(/<button(?![^>]*\bdisabled="")[^>]*>Review later<\/button>/);

    const grantsHtml = renderInUi(createElement(ConnectedAgents));
    expect(grantsHtml).toContain('Sample Coach Agent');
    expect(grantsHtml).toContain('The sample agent is read-only');
    expect(grantsHtml).not.toContain('>Disconnect</button>');
  });

  it.each([true, false])(
    'allows rejection and disconnection for real connections with publicDemo=%s',
    (demo) => {
      workspaceMock.publicDemo = demo;
      const dialogHtml = renderInUi(
        createElement(ProposalDialog, {
          onDecision: vi.fn(),
          proposal: makeProposalDetails(),
          onClose: vi.fn(),
          onApplied: vi.fn(),
        }),
      );
      expect(dialogHtml).not.toContain('This sample proposal is read-only');
      expect(dialogHtml).toMatch(/<button(?![^>]*\bdisabled="")[^>]*>Reject proposal<\/button>/);

      const grantsHtml = renderInUi(createElement(ConnectedAgents));
      expect(grantsHtml).toMatch(/<button(?![^>]*\bdisabled="")[^>]*>Disconnect<\/button>/);
    },
  );
});
