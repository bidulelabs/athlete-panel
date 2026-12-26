import { useState } from 'react';
import { ArrowLeft, ChevronDown, Info, Mountain, Timer } from 'lucide-react';
import { Button } from '@athlete-panel/ui';
import type {
  ComparisonEffort,
  PerformancePair,
  RaceComparison,
  RecordedSplit,
  SectionChange,
} from '@athlete-panel/contracts';
import { clock, type TraceUnits } from './trace-display';
import { Measurements, Values, deltaText } from './comparison-table';
import { raceDate } from './comparison-picker';
import { RecordingAnalysis } from './recording-analysis';

type Race = RaceComparison['races'][number];
type Props = { races: [Race, Race]; labels: string[]; u: TraceUnits; pair: PerformancePair };
const section = (r: Race, id: string) => r.effort?.sections.find((s) => s.id === id);
const metric = (change: SectionChange | undefined, key: string) =>
  change?.rows.find((r) => r.metric === key);
function bounds(s: RecordedSplit, u: TraceUnits) {
  return (
    [s.interval.from, s.interval.to].map((m) => Number((m / u.length).toFixed(2))).join('–') +
    ' ' +
    u.unit
  );
}
function Split({ s, u }: { s: RecordedSplit; u: TraceUnits }) {
  const { stats } = s;
  return (
    <div className="rc-split">
      <a target="_blank" rel="noreferrer" href={s.ownerPath}>
        {s.id} · {bounds(s, u)}
      </a>
      <strong>
        {s.movingPaceSecondsPerKm == null
          ? '—'
          : u.value('pace', s.movingPaceSecondsPerKm) + u.labels.pace}
      </strong>
      <small>
        {s.meanGradePercent == null
          ? 'Grade unknown'
          : Number(s.meanGradePercent.toFixed(2)) + '% grade'}{' '}
        ·{' '}
        {s.verticalMetersPerMovingHour == null
          ? '—'
          : u.value('vertical', s.verticalMetersPerMovingHour) + ' ' + u.labels.vertical}{' '}
        vertical
      </small>
      <small>
        {clock(stats.elapsedSeconds)} elapsed ·{' '}
        {stats.movingSeconds === null ? '—' : clock(stats.movingSeconds)} moving ·{' '}
        {stats.stoppedSeconds === null ? '—' : clock(stats.stoppedSeconds)}{' '}
        {stats.recordedPauseSeconds !== null ? 'timer' : 'detected'} stops ·{' '}
        {clock(stats.excludedSeconds)} missing
      </small>
      {stats.sensors && (
        <small>
          HR {clock(stats.sensors.heartRateBpm.coveredSeconds)} · cadence{' '}
          {clock(stats.sensors.cadenceCyclesPerMinute.coveredSeconds)} covered
        </small>
      )}
    </div>
  );
}
function Evidence({
  x,
  y,
  c,
  u,
  labels,
}: {
  x: RecordedSplit;
  y: RecordedSplit;
  c: SectionChange;
  u: TraceUnits;
  labels: string[];
}) {
  return (
    <details className="rc-evidence">
      <summary>
        {x.id} / {y.id} · {u.distance(c.commonMeters)} common · {c.method}
      </summary>
      <div className="rc-grid">
        <Split s={x} u={u} />
        <Split s={y} u={u} />
      </div>
      <Measurements rows={c.rows} labels={labels} u={u} />
    </details>
  );
}
function Within({
  races,
  labels,
  u,
  kind,
}: {
  races: Props['races'];
  labels: string[];
  u: TraceUnits;
  kind: 'climb' | 'descent';
}) {
  const [selected, select] = useState(1);
  const r = races[selected]!,
    effort = r.effort;
  const eligible = effort?.within.filter((c) => section(r, c.section)?.kind === kind) ?? [];
  const first = eligible[0];
  const pace = metric(first, 'pace');
  const half = metric(
    effort?.within.find((c) => c.section === 'halves-2'),
    'elapsed',
  );
  return (
    <>
      <div className="rc-line">
        <h3>Early vs late</h3>
        <div className="trace-axis" role="group" aria-label="Inspect an effort">
          {races.map((item, i) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={i === selected}
              onClick={() => select(i)}
            >
              {labels[i]}
            </button>
          ))}
        </div>
      </div>
      {first && pace ? (
        <>
          <div className="rc-note">
            <strong>
              {half && (
                <>
                  In {labels[selected]}, the second half was {deltaText(half, u, true)}.{' '}
                </>
              )}
              The late {kind} was {deltaText(pace, u, true)}.
            </strong>
            <small>
              {half && (
                <>
                  Elapsed time went from {clock(half.baseline!)} to {clock(half.value!)}.{' '}
                </>
              )}
              Moving pace compares the first and last eligible {kind}. Similar grades can differ in
              difficulty.
            </small>
          </div>
          <div className="rc-grid">
            {[first.baselineSection, first.section].map((id) => {
              const s = section(r, id)!;
              return (
                <a target="_blank" rel="noreferrer" className="rc-fact" key={id} href={s.ownerPath}>
                  <small>
                    {s.id} · {bounds(s, u)}
                  </small>
                  <strong>
                    {u.value('pace', s.movingPaceSecondsPerKm)}
                    {u.labels.pace}
                  </strong>
                </a>
              );
            })}
          </div>
          <details>
            <summary>Grade, timing and sensor coverage</summary>
            {eligible.map((c, i) => (
              <div key={c.section}>
                {i > 0 && <strong>Alternative {i}</strong>}
                <Evidence
                  x={section(r, c.baselineSection)!}
                  y={section(r, c.section)!}
                  c={c}
                  u={u}
                  labels={['Early', 'Late']}
                />
              </div>
            ))}
          </details>
        </>
      ) : (
        <p>No comparable early and late {kind} with complete timing.</p>
      )}
    </>
  );
}
function Group({
  changes,
  title,
  kind,
  ...props
}: Props & { changes: SectionChange[]; title: string; kind?: 'climb' | 'descent' }) {
  const {
    u,
    races: [a, b],
    labels,
  } = props;
  const key = kind ? 'pace' : 'elapsed';
  const available =
    kind &&
    props.races.some((r) => r.effort?.within.some((c) => section(r, c.section)?.kind === kind));
  if (!changes.length && !available) return null;
  return (
    <details className="rc-group">
      <summary>
        {kind ? <Mountain /> : <Timer />}
        {title}
        <small>{changes.length ? changes.length + ' matched' : 'Within each race'}</small>
        <ChevronDown />
      </summary>
      {changes.length > 0 && (
        <>
          <table className="rc-table" aria-label={title}>
            <thead>
              <tr>
                <th>{kind ? 'Moving pace' : 'Elapsed'}</th>
                <th>{labels[0]}</th>
                <th>{labels[1]}</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {changes.map((c, i) => {
                const s = section(b, c.section)!;
                const label =
                  kind && changes.length === 2
                    ? (i ? 'Late ' : 'Early ') + kind
                    : s.kind === 'half'
                      ? s.id === 'halves-1'
                        ? 'First half'
                        : 'Second half'
                      : s.id;
                return (
                  <tr key={c.section}>
                    <th scope="row">
                      <a href={s.ownerPath} target="_blank" rel="noreferrer">
                        {label}
                      </a>
                      <small>{bounds(s, u)}</small>
                    </th>
                    <Values row={metric(c, key)!} u={u} />
                  </tr>
                );
              })}
            </tbody>
          </table>
          <details>
            <summary>Inspect both recordings</summary>
            {changes.map((c) => (
              <Evidence
                key={c.section}
                c={c}
                x={section(a, c.baselineSection)!}
                y={section(b, c.section)!}
                u={u}
                labels={labels}
              />
            ))}
          </details>
        </>
      )}
      {kind && <Within {...props} kind={kind} />}
      <Button
        variant="ghost"
        onClick={(e) => {
          const group = e.currentTarget.closest('details')!;
          group.open = false;
          group.querySelector('summary')?.focus();
          document.getElementById('rc-start')?.scrollIntoView();
        }}
      >
        <ArrowLeft /> Back to comparison
      </Button>
    </details>
  );
}
export function Coverage({ effort }: { effort: ComparisonEffort }) {
  const t = effort.totals;
  return (
    <small>
      {effort.source} · {effort.format.toUpperCase()} · revision {effort.stamp.recordingRevision} ·{' '}
      {effort.pauseBasis} stops · {clock(t.excludedSeconds)} missing ·{' '}
      {clock(t.elevationCoverageSeconds)} elevation coverage
      {t.sensors &&
        ' · ' +
          clock(t.sensors.heartRateBpm.coveredSeconds) +
          ' HR · ' +
          clock(t.sensors.cadenceCyclesPerMinute.coveredSeconds) +
          ' cadence'}
    </small>
  );
}
export function ComparisonDetail({ data, ...props }: Props & { data: RaceComparison }) {
  const {
    pair,
    races: [a, b],
    u,
    labels,
  } = props;
  const [plot, choose] = useState(b.effort ? b : a);
  if (!a.effort && !b.effort) return null;
  const matches = (kind: string) =>
    pair.sections.filter((c) => section(b, c.section)?.kind === kind);
  const climbs = matches('climb'),
    halves = matches('half');
  const second = metric(
    halves.find((s) => s.section === 'halves-2'),
    'elapsed',
  );
  const last = metric(climbs.at(-1), 'elapsed');
  const exclusions = [
    ...new Set([...pair.exclusions, ...props.races.flatMap((r) => r.effort?.exclusions ?? [])]),
  ];
  return (
    <section className="rc-recorded">
      <div className="rc-line">
        <h2>Recorded splits</h2>
        <details className="rc-method">
          <summary>
            <Info /> How sections match
          </summary>
          {[...data.method, ...exclusions].map((m) => (
            <p key={m}>{m}</p>
          ))}
        </details>
      </div>
      {second && (
        <div className="rc-note">
          <strong>
            {deltaText(second, u, true)} in the second half
            {last && (
              <>
                , {Math.sign(last.delta!) !== Math.sign(second.delta!) ? 'but' : 'and'}{' '}
                {deltaText(last, u, true)} on the last matched climb
              </>
            )}
            .
          </strong>
          <small>
            {labels[1]} vs {labels[0]} · Elapsed time including stops
          </small>
        </div>
      )}
      {!pair.sections.length && <p>No reliable local overlap. Check individual efforts below.</p>}
      {pair.exclusions
        .filter((x) => x.startsWith('Unmatched'))
        .map((x) => (
          <p key={x}>{x}</p>
        ))}
      <Group {...props} changes={climbs} kind="climb" title="Matched climbs" />
      {halves.length > 0 && (
        <div className="rc-halves">
          {halves.map((c) => (
            <span key={c.section}>
              {c.section === 'halves-1' ? 'First' : 'Second'} half{' '}
              <strong>{deltaText(metric(c, 'elapsed')!, u)}</strong>
            </span>
          ))}
        </div>
      )}
      {data.evidence.query.includeSensors && plot.effort && (
        <>
          <RecordingAnalysis comparison key={plot.id} raceId={plot.id} onMatch={() => {}} />
          <div className="rc-controls">
            {props.races
              .filter((r) => r.effort)
              .map((r) => (
                <Button
                  variant="outline"
                  aria-pressed={r.id === plot.id}
                  key={r.id}
                  onClick={() => choose(r)}
                >
                  {raceDate(r)} · {r.effort!.format.toUpperCase()}
                </Button>
              ))}
          </div>
        </>
      )}
      <Group {...props} changes={[...halves, ...matches('distance')]} title="Pacing & stops" />
      <Group {...props} changes={matches('descent')} kind="descent" title="Matched descents" />
      <details>
        <summary>All included sections</summary>
        {props.races.map((r) => (
          <div key={r.id}>
            <h3>{raceDate(r)}</h3>
            {r.effort?.sections.map((s) => (
              <Split key={s.id} s={s} u={u} />
            ))}
          </div>
        ))}
      </details>
    </section>
  );
}
