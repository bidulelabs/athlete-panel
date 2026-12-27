import {
  defaultWorkspaceWorkoutScope,
  workspaceEnvelopeSchema,
  type WorkspaceEnvelope,
  type WorkspaceWorkoutScope,
} from '../packages/contracts/src';
import { readSnapshot, type Transaction } from '../packages/host/src/db';
import { contractValue } from '../packages/host/src/http';
import {
  pluginStatus,
  isDeployedPluginEnabled,
  readRuntimePluginEnabled,
} from '../packages/host/src/plugins';
import { readOnboarding } from '../packages/host/src/onboarding';
import { status } from '../plugins/garmin/public/server';
import {
  noAgentWorkspaceLists,
  readAgentWorkspaceLists,
} from '../plugins/agent-bridge/public/server';
import { loadWorkspace } from './services';
import {
  calendarTrainingSelection,
  hasSavedWorkouts,
  withRecordedCompletions,
  historyPage,
} from '../plugins/training/public/server';
import { activityIdsInRange } from '../plugins/activity-records/public/server';
import { readActivitySources } from './activity-sources';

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
  demoSessionHash?: string,
): Promise<WorkspaceEnvelope> {
  return readSnapshot((tx) => workspaceSnapshot(tx, range, workoutScope, demoSessionHash));
}
async function workspaceSnapshot(
  sql: Transaction,
  range: DateRange,
  workoutScope: WorkspaceWorkoutScope,
  demoSessionHash?: string,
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
  const [state, plugins, garmin, agentLists, changes, jobs, operational] = await Promise.all([
    loadWorkspace(sql, range, { trainingSelection }),
    pluginStatus(sql),
    (await readRuntimePluginEnabled('garmin', sql))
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
    isDeployedPluginEnabled('agent-bridge')
      ? readAgentWorkspaceLists(sql, demoSessionHash)
      : Promise.resolve(noAgentWorkspaceLists),
    historyPage(sql),
    sql<
      JobRow[]
    >`select id,status,kind,progress,error,next_run_at as "nextRunAt",attempts from host.jobs order by created_at desc limit 50`,
    sql<
      { key: string; value: unknown }[]
    >`select key,value from host.settings where key in ('worker','lastBackup','backupAttempt','backupSchedule','composition')`,
  ]);
  const [schema, onboarding, activitySources] = await Promise.all([
    sql<
      { pluginId: string; name: string; appliedAt: Date }[]
    >`select plugin_id as "pluginId",name,applied_at as "appliedAt" from host.migrations order by applied_at,name`,
    readOnboarding(sql),
    readActivitySources(garmin, sql),
  ]);
  return contractValue(workspaceEnvelopeSchema, {
    state: withRecordedCompletions(state),
    hasWorkouts: state.workouts.length > 0 || (await hasSavedWorkouts(sql)),
    plugins,
    garmin,
    onboarding,
    activitySources,
    ...agentLists,
    changes: changes.entries,
    ...(changes.hasMore && { hasOlderChanges: true }),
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
