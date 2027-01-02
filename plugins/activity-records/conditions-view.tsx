'use client';
import { useState, useEffect } from 'react';
import { CloudSun, PersonStanding, ChevronDown, Watch, SunMedium, Pencil } from 'lucide-react';
import {
  Button,
  useWorkspace,
  type ExtensionSelection,
  type PluginPageProps,
} from '@athlete-panel/ui';
import type { OwnerConditions, ConditionTarget, Temperature } from '@athlete-panel/contracts';
import { convertTemperature, observationText } from './condition-measurements';
import { ConditionEditor } from './condition-editor';
import { CompareAction } from './comparison-view';
import './conditions.css';

type Unit = Temperature['unit'];
const time = (at: string, zone: string) =>
  new Date(at).toLocaleString('en-GB', {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
const span = (s: number) => (s % 60 === 0 ? s / 60 + ' min' : Number(s.toFixed(2)) + ' s');
function Device({ page, unit }: { page: OwnerConditions; unit: Unit }) {
  const d = page.device!;
  const temp = (value: number) => Number(convertTemperature({ value, unit: 'C' }, unit).toFixed(2));
  const total = page.elapsedSeconds ?? page.plot?.at(-1)?.toSeconds;
  const x = (s: number) => (s / (total || 1)) * 500;
  const y = (n: number) => 58 - (50 * (n - d.min)) / Math.max(1, d.max - d.min);
  return (
    <div className="ec-source">
      <div className="ec-title">
        <Watch size={16} /> <strong>Device temperature</strong>
        <strong>
          {temp(d.min)}
          {d.min !== d.max ? '–' + temp(d.max) : ''} °{unit}
        </strong>
      </div>
      <p>
        {d.origin === 'recording'
          ? 'Race recording'
          : [page.provider, 'activity route'].filter(Boolean).join(' ')}{' '}
        · {d.format.toUpperCase()} · {span(d.coveredSeconds)}
        {page.elapsedSeconds != null ? ' of ' + span(page.elapsedSeconds) : ''} recorded · Body heat
        can affect a watch.
      </p>
      {!!page.plot?.length && total != null && total > 0 && (
        <svg
          viewBox="0 0 500 65"
          preserveAspectRatio="none"
          role="img"
          aria-label="Device temperature over elapsed time"
        >
          {d.gaps.map((g) => (
            <rect
              key={g.fromSeconds}
              x={x(g.fromSeconds)}
              width={x(g.toSeconds - g.fromSeconds)}
              height={65}
              fill="var(--surface-raised)"
              stroke="var(--muted)"
              strokeDasharray="3 4"
            />
          ))}
          {page.plot?.map((t, i) => {
            const previous = page.plot?.[i - 1];
            const left = x(t.fromSeconds),
              right = x(t.toSeconds),
              height = y(t.celsius);
            return (
              <g key={i}>
                <rect
                  x={left}
                  y={height}
                  width={right - left}
                  height={64 - height}
                  fill="currentColor"
                  opacity=".1"
                />
                <path
                  d={`M${left} ${previous?.toSeconds === t.fromSeconds ? y(previous.celsius) : height}V${height}H${right}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </svg>
      )}
      {d.gaps.slice(0, 3).map((g) => (
        <p key={g.fromSeconds}>
          <b>{span(g.toSeconds - g.fromSeconds)} gap</b> · +{span(g.fromSeconds)} to +
          {span(g.toSeconds)}
        </p>
      ))}
      {d.gapCount > 3 && <p>{d.gapCount} gaps in total</p>}
      <p>
        {time(d.observedAt, page.zone)} – {time(d.lastObservedAt, page.zone)} · {d.samples} readings
      </p>
    </div>
  );
}
export function WorkoutConditions({
  data,
  selection,
}: PluginPageProps & { selection?: ExtensionSelection }) {
  const w = selection?.kind === 'workout' && data.workouts.find((w) => w.id === selection.id);
  return w && w.completion && w.completion.status !== 'skipped' ? (
    <Conditions kind="workout" id={w.id} />
  ) : null;
}
export function Conditions(target: ConditionTarget) {
  const { publicDemo } = useWorkspace();
  return publicDemo ? null : <View key={target.kind + target.id} {...target} />;
}
function View({ kind, id }: ConditionTarget) {
  const { request, data, read } = useWorkspace();
  const [page, setPage] = useState<OwnerConditions>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [unit, setUnit] = useState<Unit>(data.profile?.units === 'imperial' ? 'F' : 'C');
  const [editing, setEditing] = useState<'report' | 'ambient'>();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let current = true;
    void request('activity-records', 'effort-conditions', { kind, id }).then(
      (result) => {
        if (current) {
          setPage(result);
          setFailed(false);
        }
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [kind, id, request, read.receivedAt, reload]);
  if (!page)
    return failed ? (
      <Button variant="ghost" onClick={() => setReload((n) => n + 1)}>
        Retry conditions
      </Button>
    ) : null;
  const report = page.observations.find((r) => r.source === 'report'),
    air = page.observations.find((r) => r.source !== 'report');
  const heat = page.heat?.filter((v) => v.limited);
  const summary = heat?.length
    ? 'Limited by heat'
    : report
      ? 'Reported · ' + observationText(report.values, unit)
      : air
        ? 'Estimated · ' + observationText(air.values, unit)
        : page.device
          ? 'Device · ' + span(page.device.coveredSeconds)
          : 'Optional';
  const record = (r: typeof report) =>
    r && (
      <>
        <div>{observationText(r.values, unit)}</div>
        <p>
          {r.observedAt ? time(r.observedAt, page.zone) : r.date}
          {r.source === 'station'
            ? ' · Weather station'
            : r.source === 'grid'
              ? ' · Grid estimate'
              : ''}
          {r.stale ? ' · Check saved time' : ''}
        </p>
      </>
    );
  const edit = (reporting: boolean) => (
    <Button
      variant="link"
      disabled={!!editing || failed}
      onClick={() => {
        setNotice('');
        setEditing(reporting ? 'report' : 'ambient');
      }}
    >
      <Pencil size={13} />
      {reporting ? (report ? 'Edit report' : 'Add report') : air ? 'Edit estimate' : 'Add estimate'}
    </Button>
  );
  return (
    <div className="effort-conditions">
      <div className="ec-head">
        <Button
          variant="ghost"
          aria-label={kind === 'workout' ? 'Conditions and sources' : undefined}
          disabled={!!editing}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <SunMedium size={17} />
          <strong>{kind === 'workout' ? 'Effort conditions' : 'Conditions'}</strong>
          {!open && <span>{summary}</span>}
          <ChevronDown size={16} />
        </Button>
        {open && (
          <div role="group" aria-label="Display temperature">
            {(['C', 'F'] as const).map((u) => (
              <Button variant="ghost" key={u} aria-pressed={unit === u} onClick={() => setUnit(u)}>
                °{u}
              </Button>
            ))}
          </div>
        )}
      </div>
      {failed && (
        <p role="alert">
          Could not refresh conditions.{' '}
          <Button variant="link" onClick={() => setReload((n) => n + 1)}>
            Retry
          </Button>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {open && (
        <>
          <div className="ec-columns">
            <div>
              {page.activityId && (
                <CompareAction key={page.contextDigest} id={page.activityId} conditions={unit} />
              )}
              <div className="ec-source">
                <div className="ec-title">
                  <PersonStanding size={16} />
                  <strong>Your report</strong>
                  {edit(true)}
                </div>
                {heat?.map((v) => (
                  <div key={v.id}>Limited by heat · {v.source} feedback</div>
                ))}
                {record(report)}
                {!report && !heat?.length && <p>No report yet</p>}
                {page.shared && (
                  <p>Shared with {kind === 'race' ? 'the linked effort' : 'Race Review'}</p>
                )}
              </div>
              {page.warnings
                .filter(
                  (w) =>
                    !w.startsWith('The device recording') &&
                    !w.startsWith('Device readings differ'),
                )
                .map((w) => (
                  <p key={w}>{w}</p>
                ))}
            </div>
            <div>
              <div className="ec-source">
                <div className="ec-title">
                  <CloudSun size={16} />
                  <strong>Estimated air</strong>
                  {edit(false)}
                </div>
                {record(air) ?? <p>No historical estimate</p>}
              </div>
              {page.device ? <Device page={page} unit={unit} /> : <p>No device temperature</p>}
            </div>
          </div>
          {editing && (
            <ConditionEditor
              page={page}
              displayUnit={unit}
              report={editing === 'report'}
              close={() => setEditing(undefined)}
              saved={() => {
                setEditing(undefined);
                setNotice('Conditions saved');
                setReload((n) => n + 1);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
