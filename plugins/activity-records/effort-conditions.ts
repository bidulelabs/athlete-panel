import {
  activityProviderLabel,
  conditionRecordSchema,
  conditionSaveSchema,
  conditionTargetSchema,
  effortConditionsSchema,
  emptyWorkspace,
  historicalScope,
  planningScope,
  type ConditionCommand,
  type ConditionTarget,
  type ConditionRecord,
  type GrantScope,
  type OwnerConditions,
  type EntityChange,
  type EffortConditions,
} from '@athlete-panel/contracts';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { canonical, digest } from '../../packages/host/src/crypto';
import { readSnapshot, transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { idempotent } from '../../packages/host/src/idempotency';
import { persistAndAudit } from '../../instance/commit';
import { loadProfile } from '../../instance/services';
import { conditionParent, requireConditionParent as allowed } from '../training/public/server';
import { formatDateInTimeZone, todayInTimeZone } from '../training/public/shared';
import { visibleRaceActivities } from './imported-activities';
import { recordedMeasurements, recordingMetadata } from './race-recordings';
import { readComparisonTrack } from './track-points';
import { temperatureSeries, convertTemperature } from './condition-measurements';

type Agent = { access: GrantScope; grantId: string };
export async function assertConditionAccess(tx: Transaction, access: GrantScope) {
  const h = historicalScope(access);
  allowed(
    !isPublicDemo() &&
      h?.conditions?.read &&
      !planningScope(access)?.logOnly &&
      (await readRuntimePluginEnabled('agent-bridge', tx)) &&
      (await readRuntimePluginEnabled('activity-records', tx)) &&
      (await readRuntimePluginEnabled('training', tx)),
  );
  return h;
}

async function resolveParent(tx: Transaction, target: ConditionTarget, agent: Agent | null) {
  allowed(!isPublicDemo());
  const h = agent ? await assertConditionAccess(tx, agent.access) : null;
  const zone = (await loadProfile(tx))?.timezone ?? 'UTC',
    today = todayInTimeZone(zone);
  const parent = await conditionParent(
    tx,
    target,
    h,
    today,
    await readRuntimePluginEnabled('race-analysis', tx),
  );
  const { activityId, raceDate, workoutId, sampleId } = parent;
  const [activity] = activityId ? await visibleRaceActivities(tx, [activityId]) : [];
  if (activityId) allowed(activity);
  const date = activity?.localDate ?? parent.date!;
  const startedAt = activity?.startedAt ?? parent.start;
  const start = startedAt ? Date.parse(startedAt) : null;
  const elapsedSeconds = activity ? (activity.elapsedSeconds ?? null) : parent.elapsedSeconds;
  const inDates = (day: string) =>
    day <= today &&
    (!h ||
      ((!h.from || day >= h.from) &&
        day <= h.to &&
        (!raceDate || !!(h.raceHistory && day >= h.raceHistory.from && day <= h.raceHistory.to))));
  const inScope = (stamp: number) => inDates(formatDateInTimeZone(new Date(stamp), zone));
  allowed(inDates(date));
  if (h) {
    allowed((!raceDate || raceDate === date) && (!parent.date || parent.date === date));
    if (start !== null)
      allowed(
        inScope(start) &&
          inScope(start + 1000 * Math.max(activity?.durationSeconds ?? 0, elapsedSeconds ?? 0)),
      );
    if (sampleId) {
      const m = await recordingMetadata(tx, sampleId);
      if (m)
        allowed((m.first === null || inScope(m.first)) && (m.last === null || inScope(m.last)));
    }
  }
  let anchor: ConditionTarget = activityId
    ? { kind: 'activity', id: activityId }
    : workoutId
      ? { kind: 'workout', id: workoutId }
      : target;
  // Preserve direct entries made before a link. Never move a saved report
  // onto another recording as a side effect of linking or unlinking.
  if (target.kind !== anchor.kind) {
    const [own] =
      await tx`select 1 from activity_records.records where kind='condition' and not deleted
      and data#>>'{target,id}'=${target.id} and data#>>'{target,kind}'=${target.kind} limit 1`;
    if (own) anchor = target;
  }
  const ownerPath =
    target.kind === 'race'
      ? '/races?race=' + target.id + '&tab=review'
      : target.kind === 'workout'
        ? '/calendar?date=' + date + '&workout=' + target.id
        : '/activities?date=' + date + '&activity=' + target.id;
  return {
    h,
    zone,
    parent,
    activity,
    date,
    startedAt,
    start,
    elapsedSeconds,
    anchor,
    ownerPath,
    inScope,
    inDates,
  };
}

async function deviceReadings(tx: Transaction, p: Awaited<ReturnType<typeof resolveParent>>) {
  const { parent, start, elapsedSeconds, h, inScope } = p;
  const stored = parent.sampleId ? await recordedMeasurements(tx, parent.sampleId) : null;
  const temperatures = stored?.temperatureC;
  if (stored && temperatures) {
    const samples = stored.samples.map(([time, , , , , , , gap], i) => ({
      time,
      value: temperatures[i] ?? null,
      breakBefore: !!gap,
    }));
    const origin = start ?? samples[0]?.time;
    if (origin !== undefined)
      return temperatureSeries(samples, origin, elapsedSeconds, stored.format);
  }
  if (!parent.activityId || start === null) return {};
  const [route] = await tx<
    { gpx: string; generation: string }[]
  >`select gpx,xmin::text as generation from activity_records.routes where activity_id=${parent.activityId} and gpx like '%atemp%'`;
  if (!route) return {};
  const points = readComparisonTrack(route.gpx).flatMap((f) =>
    f.time === null
      ? []
      : [{ time: f.time, value: f.temperatureC ?? null, breakBefore: f.newSegment }],
  );
  if (h && points.length) {
    const times = points.map((f) => f.time);
    allowed(
      inScope(times.reduce((a, b) => Math.min(a, b))) &&
        inScope(times.reduce((a, b) => Math.max(a, b))),
    );
  }
  return {
    ...temperatureSeries(points, start, elapsedSeconds, 'gpx'),
    generation: route.generation,
  };
}

export async function readConditions(
  tx: Transaction,
  target: ConditionTarget,
  agent: Agent | null,
): Promise<OwnerConditions> {
  const p = await resolveParent(tx, target, agent);
  const { zone, activity, parent, anchor, date, startedAt, start, elapsedSeconds, h, ownerPath } =
    p;
  const rows = await tx<
    { data: unknown; revision: number; deleted: boolean }[]
  >`select data,revision,deleted from activity_records.records
 where kind='condition' and data#>>'{target,kind}'=${anchor.kind} and data#>>'{target,id}'=${anchor.id} order by id`;
  const warnings: string[] = [];
  const observations = rows.flatMap((r) => {
    if (r.deleted) return [];
    const record = conditionRecordSchema.parse(r.data);
    const c = record.values.coverage;
    const observedAt =
      record.startedAt && c.kind !== 'unknown'
        ? new Date(
            Date.parse(record.startedAt) + ('fromSeconds' in c ? c.fromSeconds : 0) * 1000,
          ).toISOString()
        : null;
    if (h)
      allowed(
        p.inDates(record.date) &&
          (anchor.kind !== 'race' || !record.startedAt || !!h.raceHistory?.raceResults) &&
          (!record.startedAt || p.inScope(Date.parse(record.startedAt))) &&
          (!observedAt || p.inScope(Date.parse(observedAt))) &&
          (!record.startedAt ||
            c.kind !== 'interval' ||
            p.inScope(Date.parse(record.startedAt) + c.toSeconds * 1000)),
      );
    const stale =
      record.date !== date ||
      record.startedAt !== startedAt ||
      (elapsedSeconds !== null &&
        (('fromSeconds' in c && c.fromSeconds > elapsedSeconds) ||
          (c.kind === 'interval' && c.toSeconds > elapsedSeconds)));
    if (stale) warnings.push('The effort time changed. Check the saved observation.');
    return [{ ...record, stale, observedAt }];
  });
  if (target.kind === 'race' && anchor.kind === 'race' && parent.activityId)
    warnings.push('Saved for this race only. Review the linked recording separately.');
  const readings = await deviceReadings(tx, p);
  const { device, plot } = readings;
  const heat = parent.heat.filter((r) => r.date === date);
  if (parent.raceDate && parent.raceDate !== date)
    warnings.push('The race and recording dates differ.');
  const values = observations.flatMap((r) =>
    r.values.temperature ? [convertTemperature(r.values.temperature, 'C')] : [],
  );
  if (values.length > 1 && Math.abs(values[0]! - values[1]!) > 0.001)
    warnings.push('Report and air estimate differ. Check the observation times.');
  if (device) {
    if (device.gapCount) warnings.push('The device recording has gaps.');
    if (values.some((t) => t < device.min || t > device.max))
      warnings.push('Device readings differ from other observations.');
  }
  if (start === null) warnings.push('Start time unknown. Times are relative to the effort.');
  const data = {
    date,
    target,
    startedAt,
    elapsedSeconds,
    observations,
    ...(device && { device }),
    ...(heat.length && { heat }),
    warnings,
    ownerPath,
  };
  const contextDigest = digest(
    canonical({
      agent,
      data,
      zone,
      anchor,
      parent: parent.revisions,
      sample: parent.sampleId,
      generation: 'generation' in readings ? readings.generation : undefined,
      activity: activity?.revision,
      rows: rows.map((r) => r.revision),
      plot,
    }),
  );
  return {
    ...data,
    provider: activity && activityProviderLabel(activity.provider),
    activityId: anchor.kind === 'activity' ? anchor.id : undefined,
    contextDigest,
    zone,
    title: parent.title || activity?.title || 'Effort',
    shared: !!parent.raceId && anchor.kind !== 'race' && !!(activity || parent.workoutId),
    plot,
  };
}

export function projectConditions({
  provider: _provider,
  activityId: _activity,
  zone: _zone,
  title: _title,
  shared: _shared,
  plot: _plot,
  ...page
}: OwnerConditions): EffortConditions {
  return effortConditionsSchema.parse(page);
}

type Edit = {
  target: ConditionTarget;
  source: ConditionRecord['source'];
  values: ConditionCommand['values'];
  contextDigest: string;
};
export async function changeConditions(tx: Transaction, edit: Edit, agent: Agent | null) {
  if (agent)
    allowed(historicalScope(agent.access)?.conditions?.propose && edit.source === 'report');
  const page = await readConditions(tx, edit.target, agent);
  assert(
    page.contextDigest === edit.contextDigest,
    'stale_context',
    'Conditions or source records changed. Refresh and review the evidence again.',
    409,
  );
  const { anchor, inScope } = await resolveParent(tx, edit.target, agent);
  const { source, values } = edit;
  const { startedAt, elapsedSeconds, date } = page;
  const c = values?.coverage;
  if (c && 'fromSeconds' in c) {
    const end = c.kind === 'interval' ? c.toSeconds : c.fromSeconds;
    assert(
      elapsedSeconds === null || end <= elapsedSeconds,
      'invalid_coverage',
      'Choose a time within this effort.',
      400,
    );
    if (agent && startedAt) allowed(inScope(Date.parse(startedAt) + end * 1000));
  }
  if (values && source !== 'report') allowed(!values.surface);
  const existing = page.observations.find((r) => (r.source === 'report') === (source === 'report'));
  if (!values) allowed(existing && existing.source === source);
  const before = existing
    ? conditionRecordSchema.parse({
        id: existing.id,
        revision: existing.revision,
        source: existing.source,
        target: existing.target,
        values: existing.values,
        date: existing.date,
        startedAt: existing.startedAt,
      })
    : null;
  // A stable identity permits deterministic preview and revalidation, including after an undo.
  const hash = digest(canonical(['conditions', anchor, source === 'report']));
  const id =
    before?.id ??
    [
      hash.slice(0, 8),
      hash.slice(8, 12),
      '8' + hash.slice(13, 16),
      'a' + hash.slice(17, 20),
      hash.slice(20, 32),
    ].join('-');
  const [prior] = await tx<
    { revision: number }[]
  >`select revision from activity_records.records where kind='condition' and id=${id}`;
  const after = values
    ? conditionRecordSchema.parse({
        id,
        revision: (prior?.revision ?? 0) + 1,
        source,
        values,
        target: anchor,
        date,
        startedAt,
      })
    : null;
  assert(
    (before || after) &&
      (!before ||
        !after ||
        canonical({ ...before, revision: after.revision }) !== canonical(after)),
    'no_changes',
    'No changed observations.',
    400,
  );
  const changes: EntityChange[] = [
    {
      entity: 'condition',
      id,
      before,
      after,
      beforeEffectiveDate: before?.date ?? null,
      afterEffectiveDate: after?.date ?? null,
    },
  ];
  return { state: emptyWorkspace(), changes, conditionPreview: projectConditions(page) };
}

export function ownerConditions(body: unknown, ctx: OperationContext) {
  allowed(ctx.actor === 'owner' && !isPublicDemo());
  return readSnapshot((tx) => readConditions(tx, conditionTargetSchema.parse(body), null));
}
export function saveConditions(body: unknown, ctx: OperationContext) {
  allowed(ctx.actor === 'owner' && !isPublicDemo());
  const edit = conditionSaveSchema.parse(body);
  return transaction((tx) =>
    idempotent(tx, edit.idempotencyKey, { operation: 'save-conditions', ...edit }, async () => {
      const { changes } = await changeConditions(tx, edit, null);
      return { id: await persistAndAudit(tx, changes, 'Updated effort conditions') };
    }),
  );
}
