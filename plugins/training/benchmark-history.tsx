'use client';
import { useEffect, useState } from 'react';
import { Target, ChevronDown, ChevronRight, MinusCircle, Repeat2, Watch } from 'lucide-react';
import {
  Button,
  ErrorMessage,
  Field,
  Input,
  dateLabel,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import { activityComparisonPath } from '@athlete-panel/contracts';
import type {
  Benchmark,
  BenchmarkProtocol,
  BenchmarkResults,
  Workout,
} from '@athlete-panel/contracts';
import { protocolLabel, tracksWorkout } from './benchmark-results';
import { addDays, todayInTimeZone } from './dates';
import './benchmarks.css';

export const day = (date: string) => dateLabel(date, { day: 'numeric', month: 'short' });
export function clock(n: number | null) {
  if (n === null) return 'Unknown';
  const seconds = Math.round(n);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
function number(n: number) {
  return Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(n);
}
function signed(n: number) {
  return (n > 0 ? '+' : '') + number(n);
}
export function protocolCaption(p: BenchmarkProtocol) {
  return (
    (p.metric === 'averagePower'
      ? 'Average power (W)'
      : p.metric === 'climbTime'
        ? 'Elapsed time (s)'
        : protocolLabel(p) + ' · ' + p.unit) +
    ' · ' +
    (p.direction === 'higher' ? 'Higher' : 'Lower') +
    ' is better'
  );
}
export function WorkoutBenchmarks({ workout }: { workout: Workout }) {
  const { data, disconnected } = useWorkspace();
  if (disconnected) return null;
  const activityId = workout.completion?.activityId ?? undefined;
  return data.benchmarks
    .filter((b) => tracksWorkout(b, workout))
    .map((b) => (
      <BenchmarkHistory key={b.id} benchmark={b} workoutId={workout.id} activityId={activityId} />
    ));
}
type Props = { benchmark: Benchmark; workoutId?: string; activityId?: string };
export function BenchmarkHistory(props: Props) {
  const { read } = useWorkspace();
  return <History key={props.benchmark.id + read.receivedAt} {...props} />;
}
function History({ benchmark: b, workoutId, activityId }: Props) {
  const { request } = useWorkspace();
  const [results, setResults] = useState<BenchmarkResults>();
  const [failed, fail] = useState(false);
  const [retry, again] = useState(0);
  useEffect(() => {
    let active = true;
    request('training', 'benchmarks', { benchmarkId: b.id }).then(
      (p) => {
        if (active) setResults(p.results);
      },
      () => {
        if (active) fail(true);
      },
    );
    return () => {
      active = false;
    };
  }, [b.id, request, retry]);
  const p = b.protocols.at(-1)!;
  const latest = results?.attempts.find((a) => a.ref.attemptId === results.latestId);
  const previous = results?.attempts.find((a) => a.ref.attemptId === results.previousId);
  const current = results?.attempts.find(
    (a) =>
      (workoutId && a.ref.workoutId === workoutId) ||
      (activityId && a.ref.activityId === activityId),
  );
  const history = results?.attempts.filter((a) => a !== latest);
  const comparable =
    latest?.ref.activityId &&
    previous?.ref.activityId &&
    latest.ref.activityId !== previous.ref.activityId &&
    (p.metric === 'averagePower'
      ? p.durationSeconds >= 30
      : p.metric === 'climbTime' &&
        p.distanceMeters >= 100 &&
        [latest, previous].every(
          (a) => a.bounds?.fromMeters != null && a.bounds.distanceMeters === p.distanceMeters,
        ));
  const change = results?.change;
  const improved = results?.improved;
  return (
    <section className="benchmark-history" aria-label={'Benchmark · ' + b.name}>
      <div className="benchmark-heading">
        <Target size={17} aria-hidden="true" />
        <strong>Benchmark</strong>
        <span>Protocol v{b.protocols.length}</span>
      </div>
      <p>
        {b.name} · {protocolLabel(p)}
      </p>
      {results ? (
        <>
          {current?.exclusion && (
            <p className="benchmark-note">
              {current.exclusion === 'Awaiting completion'
                ? 'Awaiting completion'
                : 'This attempt is excluded · ' + current.exclusion}
            </p>
          )}
          {latest ? (
            <>
              <div className="benchmark-value">
                <strong>
                  {number(latest.value!)} {latest.unit}
                </strong>
                {change?.delta != null && (
                  <span className={improved ? 'better' : ''}>
                    {signed(change.delta)} {change.unit}
                    {change.percent !== null ? ' (' + signed(change.percent) + '%)' : ''}
                  </span>
                )}
              </div>
              {latest !== current && <p>Latest eligible effort · {day(latest.date)}</p>}
              {previous ? (
                <p>
                  Compared with{' '}
                  <strong>
                    {number(previous.value!)} {previous.unit}
                  </strong>{' '}
                  on {day(previous.date)}
                </p>
              ) : (
                <p>No previous eligible result</p>
              )}
              {comparable && (
                <a
                  className="benchmark-source"
                  href={activityComparisonPath({ attempts: [previous.ref, latest.ref] })}
                >
                  Compare recorded attempts <ChevronRight size={14} />
                </a>
              )}
              <a
                className="benchmark-source"
                href={latest.ownerPath}
                target="_blank"
                rel="noreferrer"
              >
                <Watch size={16} />
                {latest.source} · {latest.coverage}
                {latest.durationSeconds !== null ? ' · ' + clock(latest.durationSeconds) : ''}
                <ChevronRight size={14} />
              </a>
            </>
          ) : (
            <p>No eligible result yet</p>
          )}
          {results.unavailable && (
            <p>Excluded · Missing workout or recording ({results.unavailable})</p>
          )}
          {!!history?.length && (
            <details>
              <summary>
                Previous results <span>{history.length}</span>
                <ChevronDown size={16} />
              </summary>
              {history.map((a) => (
                <a
                  key={a.ref.attemptId}
                  className="benchmark-row"
                  href={a.ownerPath}
                  target="_blank"
                  rel="noreferrer"
                >
                  <time dateTime={a.date} title={a.date}>
                    {day(a.date)}
                  </time>
                  <span>{a.durationSeconds === null ? a.coverage : clock(a.durationSeconds)}</span>
                  <strong>{a.value === null ? 'Unknown' : number(a.value) + ' ' + a.unit}</strong>
                  <ChevronRight size={14} />
                  {a.exclusion && (
                    <small>
                      <MinusCircle size={13} />
                      Excluded · {a.exclusion}
                    </small>
                  )}
                </a>
              ))}
            </details>
          )}
        </>
      ) : failed ? (
        <Button
          variant="link"
          onClick={() => {
            fail(false);
            again((x) => x + 1);
          }}
        >
          History unavailable · Retry
        </Button>
      ) : (
        <p role="status">Checking results…</p>
      )}
      <Repeat benchmark={b} />
    </section>
  );
}
export function Repeat({
  benchmark: b,
  outcomeEvidence,
}: {
  benchmark: Benchmark;
  outcomeEvidence?: import('@athlete-panel/contracts').OutcomeEvidence;
}) {
  const { request, data } = useWorkspace();
  const today = todayInTimeZone(data.profile?.timezone);
  const [date, setDate] = useState(() => addDays(today, 7));
  const [open, setOpen] = useState(false);
  const action = useAction();
  if (!open)
    return (
      <Button variant="outline" className="benchmark-repeat" onClick={() => setOpen(true)}>
        <Repeat2 size={16} />
        Repeat benchmark
      </Button>
    );
  return (
    <div className="benchmark-schedule">
      <Field label="Repeat on">
        <Input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <p>
        {b.name} · {protocolLabel(b.protocols.at(-1)!)}
      </p>
      <ErrorMessage error={action.error} />
      <div className="dialog-actions">
        <Button variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button
          disabled={date < today || action.busy}
          onClick={() =>
            action.run(async () => {
              await request('training', 'mutate', {
                commands: [
                  {
                    action: 'benchmark.schedule',
                    id: b.id,
                    expectedRevision: b.revision,
                    tests: [{ date, attemptId: requestId(), workoutId: requestId() }],
                  },
                ],
                idempotencyKey: requestId(),
                outcomeEvidence,
              });
              setOpen(false);
            })
          }
        >
          Schedule test
        </Button>
      </div>
    </div>
  );
}
