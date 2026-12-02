import {
  defaultWorkspaceWorkoutScope,
  proposalExpiresAt,
  grantScopeSchema,
  workspaceEnvelopeSchema,
  type WorkspaceEnvelope,
  type WorkspaceWorkoutScope,
} from '../packages/contracts/src';
import { readSnapshot, type Transaction } from '../packages/host/src/db';
import { contractValue } from '../packages/host/src/http';
import { pluginStatus, pluginEnabled } from '../packages/host/src/plugins';
import { readOnboarding } from '../packages/host/src/onboarding';
import { status } from '../plugins/garmin/public/server';
import { loadWorkspace } from './services';
import {
  calendarTrainingSelection,
  hasSavedWorkouts,
  withRecordedCompletions,
  recentChanges,
} from '../plugins/training/public/server';
import { activityIdsInRange } from '../plugins/activity-records/public/server';
import { readActivitySources } from './activity-sources';

type ProposalRow = {
  id: string;
  status: string;
  digest: string;
  createdAt: Date;
  affectedCount: number;
  dateBounds: unknown;
  summary: string;
};
type GrantRow = {
  id: string;
  label: string;
  expiresAt: Date;
  revoked: boolean;
  scope: unknown;
};
type JobRow = {
  id: string;
  status: string;
  kind: string;
  progress: unknown;
  error: string | null;
  nextRunAt: Date;
  attempts: number;
};
function progressLabel(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  if ('label' in value && typeof value.label === 'string') return value.label;
  return 'phase' in value && typeof value.phase === 'string' ? value.phase : '';
}
type DateRange = { from: string; to: string };
export function readWorkspaceResponse(
  range: DateRange,
  workoutScope: WorkspaceWorkoutScope = defaultWorkspaceWorkoutScope,
): Promise<WorkspaceEnvelope> {
  return readSnapshot((tx) => workspaceSnapshot(tx, range, workoutScope));
}
async function workspaceSnapshot(
  sql: Transaction,
  range: DateRange,
  workoutScope: WorkspaceWorkoutScope,
): Promise<WorkspaceEnvelope> {
  const trainingSelection =
    workoutScope === 'all'
      ? undefined
      : await calendarTrainingSelection(
          sql,
          range,
          await activityIdsInRange(sql, range),
          workoutScope === 'plans',
        );
  const [state, plugins, garmin, proposals, grants, changes, jobs, operational] = await Promise.all(
    [
      loadWorkspace(sql, range, { trainingSelection }),
      pluginStatus(sql),
      pluginEnabled('garmin')
        ? status(true, sql)
        : Promise.resolve({
            connected: false,
            paused: false,
            earliestDate: null,
            lastSync: null,
            lastError: null,
            status: 'Disabled',
            coverage: [],
          }),
      sql<
        ProposalRow[]
      >`select id,status,digest,created_at as "createdAt",jsonb_array_length(changes) as "affectedCount",summary,
      (select jsonb_build_object('from',min(d.date),'to',max(d.date))
        from jsonb_array_elements(changes) c
        cross join lateral (values
          (c->>'beforeEffectiveDate'), (c->>'afterEffectiveDate'),
          (case when c->>'entity'='plan' then c#>>'{before,startDate}' end),
          (case when c->>'entity'='plan' then c#>>'{after,startDate}' end),
          (case when c->>'entity'='event' then c#>>'{before,date}' end),
          (case when c->>'entity'='event' then c#>>'{after,date}' end),
          (case when c->>'entity'='period' then c#>>'{before,startDate}' end),
          (case when c->>'entity'='period' then c#>>'{after,startDate}' end),
          (case when c->>'entity'='period' then c#>>'{before,endDate}' end),
          (case when c->>'entity'='period' then c#>>'{after,endDate}' end)
        ) d(date)) as "dateBounds" from host.proposals order by created_at desc limit 50`,
      sql<
        GrantRow[]
      >`select id,label,expires_at as "expiresAt",revoked,scope from host.grants order by created_at desc limit 50`,
      recentChanges(sql),
      sql<
        JobRow[]
      >`select id,status,kind,progress,error,next_run_at as "nextRunAt",attempts from host.jobs order by created_at desc limit 50`,
      sql<
        { key: string; value: unknown }[]
      >`select key,value from host.settings where key in ('worker','lastBackup','backupAttempt','backupSchedule','composition')`,
    ],
  );
  const [schema, onboarding, activitySources] = await Promise.all([
    sql<
      { pluginId: string; name: string; appliedAt: Date }[]
    >`select plugin_id as "pluginId",name,applied_at as "appliedAt" from host.migrations order by applied_at,name`,
    readOnboarding(sql),
    readActivitySources(garmin.connected, sql),
  ]);
  return contractValue(workspaceEnvelopeSchema, {
    state: withRecordedCompletions(state),
    hasWorkouts: state.workouts.length > 0 || (await hasSavedWorkouts(sql)),
    plugins,
    garmin,
    onboarding,
    activitySources,
    proposals: proposals.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      expiresAt: proposalExpiresAt(row.createdAt),
      warnings: [],
    })),
    grants: grants.map(({ scope, ...row }) => ({
      ...row,
      ...grantScopeSchema.parse(scope),
      expiresAt: row.expiresAt.toISOString(),
    })),
    changes,
    jobs: jobs.map((row) => ({
      ...row,
      nextRunAt: row.nextRunAt.toISOString(),
      progress: progressLabel(row.progress),
    })),
    operational: [
      ...operational,
      {
        key: 'schema',
        value: schema.map((row) => ({ ...row, appliedAt: row.appliedAt.toISOString() })),
      },
    ],
  });
}
