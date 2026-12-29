'use client';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { ArrowRight, ChartNoAxesColumn, ChevronRight, HeartPulse, Mountain } from 'lucide-react';
import {
  activityProviderLabel,
  sportTypeLabel,
  type MultisportLoad,
  type SportLoad,
  type LoadPeriod,
} from '@athlete-panel/contracts';
import {
  Button,
  Modal,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  SportIcon,
  dateLabel,
  distance,
  duration,
  elevation,
  useWorkspace,
} from '@athlete-panel/ui';
import { targetRangeLabel } from './phase-targets';
import type { MetricTotal } from './summary';
import './sport-review.css';

type Recording = SportLoad['recordings'][number];
type OpenSource = (recording: Recording) => void;
const dates = ({ from, to }: LoadPeriod) =>
  dateLabel(from) + ' – ' + dateLabel(to, { day: 'numeric', month: 'short', year: 'numeric' });
const nameOf = (s: SportLoad) =>
  (s.sportSubgroup === 'strength_training'
    ? 'Strength'
    : sportTypeLabel(s.sportSubgroup ?? s.sport)) +
  (s.sportResolution === 'unresolved' ? ' (unresolved)' : '');
const measured = (
  m: MetricTotal | undefined,
  format: (v: number) => string,
  empty = 'No sessions',
) =>
  !m || (!m.knownCount && !m.missingCount)
    ? empty
    : m.value === null
      ? 'Not measured'
      : format(m.value) + (m.missingCount ? ' (partial)' : '');
const count = (n: number | undefined, total: number) => (n ?? 0) + ' of ' + total;
const heart = (s: SportLoad) =>
  !s.actual.sessions
    ? 'No sessions'
    : !s.heartRateSessions
      ? 'No heart rate'
      : count(s.heartRateSessions, s.actual.sessions);
const sets = (n: number) => n + (n === 1 ? ' set' : ' sets');
function source(r: Recording) {
  return r.provider
    ? [r.provider, ...(r.combinedWith ?? []).map((w) => w.provider)]
        .map(activityProviderLabel)
        .join(' + ')
    : 'Logged manually';
}
function Facts({ items }: { items: string[][] }) {
  return (
    <dl className="sport-facts">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
function SessionLink({ row, units, open }: { row: Recording; units: string; open?: OpenSource }) {
  const effort = [
    row.averageHeartRateBpm == null ? 'No heart rate' : row.averageHeartRateBpm + ' bpm average',
    row.feeling && row.feeling[0]!.toUpperCase() + row.feeling.slice(1),
    row.rpe != null && 'RPE ' + row.rpe + '/10',
  ].filter(Boolean);
  const facts = [
    row.performedSets != null
      ? sets(row.performedSets)
      : row.distanceMeters != null
        ? distance(row.distanceMeters, units)
        : 'Distance unknown',
    row.elevationMeters != null
      ? 'Climb ' + elevation(row.elevationMeters, units)
      : 'Climb unknown',
    row.elevationLossMeters != null
      ? 'Descent ' + elevation(row.elevationLossMeters, units)
      : 'Descent unknown',
  ];
  const label = (
    <>
      <span>
        <strong>{row.title || 'Session'}</strong>
        <small>
          {dateLabel(row.date, { weekday: 'short', day: 'numeric', month: 'short' })} ·{' '}
          {source(row)}
        </small>
      </span>
      <strong>
        {row.durationSeconds === null ? 'Time unknown' : duration(row.durationSeconds)}
      </strong>
      <ChevronRight size={15} />
      <small>{facts.map((text) => text.replaceAll(' ', '\u00a0')).join(' · ')}</small>
      <small>{effort.join(' · ')}</small>
    </>
  );
  return open ? (
    <button className="sport-session" type="button" onClick={() => open(row)}>
      {label}
    </button>
  ) : (
    <a className="sport-session" href={row.ownerPath}>
      {label}
    </a>
  );
}

function Effort({ sport: s }: { sport: SportLoad }) {
  const { actual: a, reports } = s;
  return (
    <>
      <h3>Effort and coverage</h3>
      <Facts
        items={[
          [
            'Estimated HR load',
            s.estimatedTrimp
              ? measured(s.estimatedTrimp, (v) => Math.round(v) + ' TRIMP')
              : 'Set resting and maximum heart rate',
          ],
          ['Heart rate', heart(s)],
          [
            'Reported hard',
            reports?.feelings ? count(reports.hard, reports.feelings) + ' reports' : 'No reports',
          ],
          ['Descent measured', count(a.elevationLossMeters.knownCount, a.sessions) + ' sessions'],
          ['Time measured', count(a.durationSeconds.knownCount, a.sessions)],
          ['Distance measured', count(a.distanceMeters.knownCount, a.sessions)],
          ['Climb measured', count(a.elevationMeters.knownCount, a.sessions)],
          ['RPE reported', count(reports?.rpe, a.sessions)],
        ]}
      />
      <p>
        Hard sessions use your “hard” or “very hard” feedback. TRIMP uses recorded time, average
        heart rate and your current profile. Watch zones stay separate.
      </p>
    </>
  );
}

function SportDetail({
  load,
  sport: s,
  close,
  open,
}: {
  load: MultisportLoad;
  sport: SportLoad;
  close: () => void;
  open?: OpenSource;
}) {
  const { units } = load,
    { actual: a, planned: p } = s;
  const [next, setNext] = useState<Recording>();
  const climb = (v: number) => elevation(v, units);
  return (
    <Modal
      open={!next}
      title={nameOf(s)}
      onClose={close}
      className="sport-dialog"
      afterClose={() => {
        if (next && open) {
          close();
          open(next);
        }
      }}
    >
      <div className="sport-detail">
        <p>{dates(load.current)}</p>
        <Facts
          items={[
            ['Recorded', measured(a.durationSeconds, duration)],
            ['Planned', measured(p?.durationSeconds, duration, 'No plan')],
            ['Distance', measured(a.distanceMeters, (v) => distance(v, units))],
            ['Sessions', String(a.sessions)],
            ['Climbing', measured(a.elevationMeters, climb)],
            ['Descent', measured(a.elevationLossMeters, climb)],
            ...(s.performedSets?.knownCount
              ? [['Performed', measured(s.performedSets, sets)]]
              : []),
          ]}
        />
        {s.sport === 'running' && s.sportResolution === 'resolved' && (
          <p>Running descent only. Ski and ride measurements stay with their sports.</p>
        )}
        {p && (p.distanceMeters.knownCount > 0 || p.elevationMeters.knownCount > 0) && (
          <p>
            Planned ·{' '}
            {[
              p.distanceMeters.knownCount > 0 &&
                measured(p.distanceMeters, (v) => distance(v, units)),
              p.elevationMeters.knownCount > 0 && measured(p.elevationMeters, climb) + ' climbing',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        <h3>Recorded sessions</h3>
        {s.recordings.map((row) => (
          <SessionLink
            key={row.source + row.id}
            row={row}
            units={units ?? 'metric'}
            open={open ? setNext : undefined}
          />
        ))}
        {!s.recordings.length && <p>No sessions recorded.</p>}
        {a.sessions > 0 && <Effort sport={s} />}
      </div>
    </Modal>
  );
}

function Comparison({ load }: { load: MultisportLoad }) {
  const { current: c, previous: p, units } = load;
  if (!p?.sessions || !c.sessions) return null;
  const format = (v: number) => elevation(v, units);
  const lines = [];
  const change = load.change;
  if (!change) return null;
  if (change.elevationMeters != null && change.elevationMeters !== 0)
    lines.push(
      'Total climbing ' +
        (change.elevationMeters > 0 ? 'rose' : 'fell') +
        ' by ' +
        format(Math.abs(change.elevationMeters)),
    );
  if (change.runningDescentMeters != null && change.runningDescentMeters !== 0)
    lines.push(
      'Running descent ' +
        (change.runningDescentMeters > 0 ? 'rose' : 'fell') +
        ' from ' +
        format(p.runningDescentMeters.value!) +
        ' to ' +
        format(c.runningDescentMeters.value!),
    );
  if (!lines.length && change.enduranceSeconds != null)
    lines.push(
      'Endurance time was ' + duration(p.enduranceSeconds.value) + ' in the earlier period',
    );
  return (
    <details className="sport-compare">
      <summary>
        {lines.length ? lines.join('. ') + '. ' : ''}
        <span>Compare with {dates(p)}</span>
      </summary>
      <p>
        {measured(p.enduranceSeconds, duration)} endurance · {measured(p.runningSeconds, duration)}{' '}
        running · {measured(p.elevationMeters, format)} climbing ·{' '}
        {measured(p.runningDescentMeters, format)} running descent
      </p>
      {p.possibleDuplicateWorkoutIds.length > 0 && (
        <p>Possible duplicates are included in the earlier week.</p>
      )}
    </details>
  );
}
function SportRow({
  s,
  units,
  open,
  scale,
}: {
  s: SportLoad;
  units: string;
  open: () => void;
  scale: number;
}) {
  const a = s.actual,
    p = s.planned;
  const time = a.durationSeconds.value,
    plan = p?.durationSeconds.value;

  const label = nameOf(s);
  const description = useId();
  const climb = (v: number) => elevation(v, units);
  return (
    <button
      type="button"
      className="sport-line"
      aria-label={'Inspect ' + label}
      aria-describedby={description}
      onClick={open}
    >
      <strong>
        {s.sportSubgroup === 'backcountry_skiing' ? (
          <Mountain size={17} />
        ) : (
          <SportIcon sport={s.sportSubgroup ?? s.sport} size={17} />
        )}
        {label}
      </strong>
      <span className="sport-times">
        <span>
          <b>{measured(a.durationSeconds, duration)}</b> /{' '}
          {measured(p?.durationSeconds, duration, 'No plan')}
        </span>
        {!!scale &&
          time != null &&
          !!plan &&
          !a.durationSeconds.missingCount &&
          !p?.durationSeconds.missingCount && (
            <span className="sport-track">
              <i style={{ width: (100 * time) / scale + '%' }} />
              <i style={{ left: (100 * plan) / scale + '%' }} />
            </span>
          )}
      </span>
      <span>
        {s.performedSets?.knownCount
          ? measured(s.performedSets, sets)
          : measured(a.distanceMeters, (v) => distance(v, units))}
      </span>
      <span>
        <small>Climb </small>
        {measured(a.elevationMeters, climb)}
      </span>
      <span>
        <small>Descent </small>
        {measured(a.elevationLossMeters, climb)}
      </span>
      <span>
        {!!s.heartRateSessions && <small>HR </small>}
        {heart(s)}
      </span>
      <span>
        {a.sessions}
        <small> {a.sessions === 1 ? 'session' : 'sessions'}</small>
      </span>
      <ChevronRight size={15} />
      <span className="sr-only" id={description}>
        Recorded {measured(a.durationSeconds, duration)}. Planned{' '}
        {measured(p?.durationSeconds, duration, 'No plan')}.{a.sessions} sessions.{' '}
        {measured(a.distanceMeters, (v) => distance(v, units))} distance.
        {measured(a.elevationMeters, climb)} climbing. {measured(a.elevationLossMeters, climb)}{' '}
        descent. Heart rate on {count(s.heartRateSessions, a.sessions)} sessions.
      </span>
    </button>
  );
}

function PhaseGoals({ load }: { load: MultisportLoad }) {
  const { current: c, phase, units } = load;
  if (!phase) return null;
  const {
    weeklyDurationSeconds: time,
    weeklyElevationGainMeters: gain,
    weeklyDistanceMeters: distanceGoal,
  } = phase.targets;
  const climb = (v: number) => elevation(v, units);
  const details = [
    time &&
      measured(c.durationSeconds, duration) +
        ' of ' +
        targetRangeLabel(time, duration) +
        ' total time',
    gain &&
      measured(c.elevationMeters, climb) + ' of ' + targetRangeLabel(gain, climb) + ' climbing',
    distanceGoal && targetRangeLabel(distanceGoal, (v) => distance(v, units)) + ' distance target',
  ].filter(Boolean);
  if (!details.length) return null;
  return (
    <p>
      {phase.name} · Weekly targets · {details.join(' · ')}
    </p>
  );
}
function Coverage({ period: c }: { period: LoadPeriod }) {
  return (
    <>
      {' '}
      <div className="sport-foot">
        {!!c.sessions && (
          <span>
            <HeartPulse size={16} /> Heart rate on {count(c.heartRateSessions, c.sessions)} sessions
            ·{' '}
            {c.reports?.feelings
              ? c.reports.hard +
                ' reported hard · ' +
                count(c.reports.feelings, c.sessions) +
                ' effort reports'
              : 'No effort reports'}
          </span>
        )}
        <details>
          <summary>Coverage &amp; sources</summary>
          <p>
            {c.daysWithoutRecords.length
              ? 'No records on ' +
                c.daysWithoutRecords.map((day) => dateLabel(day)).join(', ') +
                '.'
              : 'Every day has a record.'}{' '}
            A day without records may still include training.
          </p>
          <p>
            Linked recordings count once. Endurance includes running, cycling, walking, hiking,
            swimming, rowing, wheelchair runs and walks, ski touring and cross-country skiing.
            Durations use recorded time. Partial totals include measured sessions only.
          </p>
          <p>
            Heart rate uses session averages. Garmin zone times stay separate from profile zones.
            Open a sport for recordings and sources.
          </p>
          {c.sports
            .filter((s) => s.recordings.length)
            .map((s) => (
              <p key={nameOf(s)}>
                {nameOf(s)} · {[...new Set(s.recordings.map(source))].join(', ')}
              </p>
            ))}
        </details>
      </div>
      {c.possibleDuplicateWorkoutIds.length > 0 && (
        <p>Possible duplicates are included. Review links in Calendar.</p>
      )}
    </>
  );
}
const sportKey = (s: SportLoad) => JSON.stringify([s.sport, s.sportSubgroup, s.sportResolution]);

function Breakdown({ load, open }: { load: MultisportLoad; open?: OpenSource }) {
  const { current: c, units } = load;
  const [selectedKey, select] = useState<string>();
  const selected = c.sports.find((sport) => sportKey(sport) === selectedKey);
  if (selectedKey && !selected) select(undefined);
  const scale = Math.max(
    0,
    ...c.sports.flatMap((s) => [
      s.actual.durationSeconds.value ?? 0,
      s.planned?.durationSeconds.value ?? 0,
    ]),
  );
  return (
    <div className="sport-breakdown">
      <h3>
        {!c.sessions
          ? 'No sessions recorded'
          : [
              c.enduranceSeconds.knownCount + c.enduranceSeconds.missingCount
                ? measured(c.enduranceSeconds, duration) + ' endurance'
                : 'No endurance sessions',
              c.runningSeconds.knownCount + c.runningSeconds.missingCount
                ? measured(c.runningSeconds, duration) + ' running'
                : 'No runs recorded',
            ].join(' · ')}
      </h3>
      <p>{dates(c)}</p>
      <PhaseGoals load={load} />
      <Comparison load={load} />
      {!!c.sports.length && (
        <div className="sport-line sport-head" aria-hidden="true">
          {[
            'Sport',
            'Recorded / planned',
            'Distance or sets',
            'Climbing',
            'Descent',
            'Heart rate',
            'Sessions',
          ].map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
      )}
      {c.sports.map((s) => (
        <SportRow
          key={sportKey(s)}
          s={s}
          scale={scale}
          units={units ?? 'metric'}
          open={() => select(sportKey(s))}
        />
      ))}
      <Coverage period={c} />
      {selected && (
        <SportDetail sport={selected} load={load} close={() => select(undefined)} open={open} />
      )}
    </div>
  );
}

function SportRead({ weekStart, open }: { weekStart: string; open?: OpenSource }) {
  const { request, data } = useWorkspace();
  const [attempt, retry] = useState(0);
  const [result, set] = useState<MultisportLoad | null>();
  useEffect(() => {
    let active = true;
    request('training', 'multisport-load', { weekStart }).then(
      (value) => {
        if (active) set(value);
      },
      () => {
        if (active) set(null);
      },
    );
    return () => {
      active = false;
    };
  }, [weekStart, request, data, attempt]);
  // SportRead is keyed by week. Keep the dialog and its focus target mounted
  // while a background refresh replaces the readings for this same week.
  if (result === undefined) return <p role="status">Loading sport details…</p>;
  if (result === null)
    return (
      <p role="alert">
        Sport details couldn’t load.{' '}
        <Button
          variant="outline"
          onClick={() => {
            set(undefined);
            retry((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </p>
    );
  return <Breakdown load={result} open={open} />;
}

export function SportReview({
  weekStart,
  open,
  children,
  bySport = false,
}: {
  weekStart: string;
  open?: OpenSource;
  children: ReactNode;
  bySport?: boolean;
}) {
  const { envelope } = useWorkspace();
  const charts = open && envelope.plugins.some((p) => p.id === 'charts' && p.enabled);
  return (
    <Tabs defaultValue={bySport ? 'sport' : 'summary'} className="sport-review">
      <div className="sport-switch">
        <TabsList aria-label="Weekly training">
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="sport">By sport</TabsTrigger>
        </TabsList>
        {charts && (
          <a href={'/charts?period=custom&week=' + weekStart}>
            <ChartNoAxesColumn size={15} />
            View in Charts
            <ArrowRight size={15} />
          </a>
        )}
      </div>
      <TabsContent value="summary">{children}</TabsContent>
      <TabsContent value="sport">
        <SportRead key={weekStart} weekStart={weekStart} open={open} />
      </TabsContent>
    </Tabs>
  );
}
