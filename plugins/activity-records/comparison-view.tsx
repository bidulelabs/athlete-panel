'use client';
import { useEffect, useState } from 'react';
import { ArrowLeftRight, ChartNoAxesCombined, ChevronRight, Ruler } from 'lucide-react';
import {
  Button,
  Field,
  Input,
  Modal,
  NativeSelect,
  useWorkspace,
  dateLabel,
} from '@athlete-panel/ui';
import {
  activityComparisonFromLink,
  activityComparisonQuerySchema,
  activityProviderLabel,
  comparisonSensorSchema,
  sensorNames,
  type ActivityComparison as Result,
  type ActivityComparisonQuery as Query,
  type ActivityComparisonOption as Option,
  type ActivityInterval,
  type ComparisonRow,
} from '@athlete-panel/contracts';
import { DifferenceChart, label, rangeLabel, sign, timeText, type Range } from './comparison-chart';
import './comparison.css';

const day = (date: string) => dateLabel(date, { day: 'numeric', month: 'short' });
const title = (r: Option) => (r.title || r.sport) + ' · ' + day(r.date);
const source = (r: Option) => ({ id: r.id, revision: r.revision, from: 0 });
function initial(a: Option, b: Option) {
  const meters = Math.min(a.distanceMeters ?? 0, b.distanceMeters ?? 0);
  const seconds = Math.min(a.durationSeconds ?? 0, b.durationSeconds ?? 0);
  const time = meters < 100;
  return activityComparisonQuerySchema.safeParse({
    version: 1,
    sport: a.sport,
    baselineId: b.id,
    sources: [source(a), source(b)],
    method: time ? 'equal time' : 'equal distance',
    length: time ? seconds : meters,
    metric: time ? 'power' : 'elapsed',
    direction: time ? 'higher' : 'lower',
    sensors: comparisonSensorSchema.options,
  }).data;
}
export function CompareAction({ id }: { id: string }) {
  const { request } = useWorkspace();
  const [start, setStart] = useState<Query>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    setStart(undefined);
    void request('activity-records', 'activity-comparison-options', { id }).then(
      (r) => {
        if (!active || !r.selected?.recorded) return;
        for (const o of r.options) {
          if (!o.recorded) continue;
          const q = initial(r.selected, o);
          if (q) {
            setStart(q);
            break;
          }
        }
      },
      () => {
        /* A summary remains readable independently. */
      },
    );
    return () => {
      active = false;
    };
  }, [id, request]);
  if (!start) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <ChartNoAxesCombined size={16} />
        Compare
      </Button>
      {open && <ActivityComparisonDialog initialQuery={start} onClose={() => setOpen(false)} />}
    </>
  );
}
export function LinkedComparison({ value, onClose }: { value: string; onClose: () => void }) {
  const query = activityComparisonFromLink(value);
  return query ? (
    <ActivityComparisonDialog initialQuery={query} onClose={onClose} />
  ) : (
    <Modal open title="Compare activities" onClose={onClose}>
      <div className="dialog-body">Invalid comparison link. Select the activities again.</div>
    </Modal>
  );
}

function chooseTime(q: Query) {
  return q.method === 'equal time';
}
function Setup({
  q,
  options,
  onApply,
  onClose,
}: {
  q: Query;
  options: Option[];
  onApply: (v: Query) => void;
  onClose: () => void;
}) {
  const { request } = useWorkspace();
  const [choices, setChoices] = useState(options);
  const [selected, setSelected] = useState(q);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const time = chooseTime(selected);
  const anchor = options.find((o) => o.id !== q.baselineId)!;
  useEffect(() => {
    let active = true;
    void request('activity-records', 'activity-comparison-options', { id: anchor.id, page }).then(
      (result) => {
        if (!active) return;
        setMore(result.more);
        setChoices((current) => [
          ...current,
          ...result.options.filter((o) => o.recorded && !current.some((i) => i.id === o.id)),
        ]);
      },
      () => {
        if (active) setError('Could not load other recordings. Try again.');
      },
    );
    return () => {
      active = false;
    };
  }, [request, anchor.id, page]);
  return (
    <form
      className="ac-setup"
      onSubmit={(event) => {
        event.preventDefault();
        const next = activityComparisonQuerySchema.safeParse({ ...selected, window: undefined });
        if (!next.success) setError('Select a recording and at least 100 m or 30 seconds.');
        else onApply(next.data);
      }}
    >
      <Field label="Baseline recording">
        <NativeSelect
          value={selected.baselineId}
          onChange={(e) => {
            const option = choices.find((o) => o.id === e.target.value)!;
            setSelected(
              initial(anchor, option) ?? {
                ...selected,
                baselineId: option.id,
                sources: [source(anchor), source(option)],
              },
            );
          }}
        >
          {choices
            .filter((o) => o.id !== anchor.id)
            .map((o) => (
              <option key={o.id} value={o.id}>
                {title(o)} · {o.date.slice(0, 4)}
              </option>
            ))}
        </NativeSelect>
      </Field>
      {more && (
        <Button type="button" variant="outline" onClick={() => setPage(page + 1)}>
          Load more
        </Button>
      )}
      <Field label="Match by">
        <NativeSelect
          value={selected.method}
          onChange={(e) => {
            const method = e.target.value as Query['method'];
            const duration = method === 'equal time';
            setSelected({
              ...selected,
              method,
              ...(duration !== time && {
                metric: duration ? 'distance' : 'elapsed',
                direction: duration ? 'higher' : 'lower',
                length: duration ? 60 : 1000,
                sources: selected.sources.map((s) => ({ ...s, from: 0 })),
              }),
            });
          }}
        >
          {activityComparisonQuerySchema.shape.method.options.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Primary measurement">
        <NativeSelect
          value={selected.metric}
          onChange={(e) => {
            const metric = e.target.value as Query['metric'];
            const direction = ['power', 'distance'].includes(metric)
              ? 'higher'
              : ['cadence', 'heartRate'].includes(metric)
                ? 'context'
                : 'lower';
            setSelected({ ...selected, metric, direction });
          }}
        >
          {time ? (
            <option value="distance">Distance</option>
          ) : (
            <option value="elapsed">Elapsed time</option>
          )}
          <option value="moving">Moving time</option>
          <option value="stops">Stop time</option>
          {!time && <option value="pace">Moving pace</option>}
          {selected.sensors.map((k) => (
            <option key={k} value={k}>
              {sensorNames[k]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <p>
        {time
          ? 'Compare the same duration on each recording.'
          : 'Use measured offsets from each start. A confirmed section requires a unique forward route match.'}
      </p>
      {selected.sources.map((s, i) => (
        <Field
          key={s.id}
          label={
            title(choices.find((o) => o.id === s.id)!) + ' · start (' + (time ? 's' : 'm') + ')'
          }
        >
          <Input
            type="number"
            step="any"
            min={0}
            required
            value={s.from}
            onChange={(e) =>
              setSelected({
                ...selected,
                sources: selected.sources.map((o, j) =>
                  i === j ? { ...o, from: Number(e.target.value) } : o,
                ),
              })
            }
          />
        </Field>
      ))}
      <Field label={'Length (' + (time ? 's' : 'm') + ')'}>
        <Input
          type="number"
          step="any"
          min={time ? 30 : 100}
          required
          value={selected.length || ''}
          onChange={(e) => setSelected({ ...selected, length: Number(e.target.value) })}
        />
      </Field>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit">Compare sections</Button>
      </div>
    </form>
  );
}
function amount(r: ComparisonRow, n: number | null, miles: boolean) {
  if (n === null) return '—';
  if (r.unit === 's') return timeText(n);
  if (r.unit === 'm') return label(Math.abs(n), false, miles);
  if (r.unit === 's/km') return timeText(n * (miles ? 1.609344 : 1)) + (miles ? '/mi' : '/km');
  return Number(Math.abs(n).toFixed(1)) + ' ' + r.unit;
}
function Table({
  a,
  b,
  rows,
  miles,
  edit = false,
}: {
  a: ActivityInterval;
  b: ActivityInterval;
  rows: ComparisonRow[];
  miles: boolean;
  edit?: boolean;
}) {
  return (
    <table className="ac-table">
      <thead>
        <tr>
          <th>Measurement</th>
          <th>
            {day(a.date)} <small>Baseline</small>
          </th>
          <th>
            {day(b.date)} <small>Compared</small>
          </th>
          {!edit && <th>Change</th>}
        </tr>
      </thead>
      <tbody>
        {edit && (
          <tr>
            <th>Bounds</th>
            {[a, b].map((s) => (
              <td key={s.id}>{rangeLabel(s.bounds, s.bounds.axis === 'seconds', miles)}</td>
            ))}
          </tr>
        )}
        {rows.map((r) => (
          <tr key={r.metric}>
            <th>
              {r.metric === 'elapsed'
                ? 'Elapsed time'
                : r.metric === 'stops'
                  ? 'Stop time'
                  : r.source}
            </th>
            <td>{amount(r, r.baseline, miles)}</td>
            <td>{amount(r, r.value, miles)}</td>
            {!edit && (
              <td>
                {r.delta === null ? '—' : sign(r.delta) + amount(r, r.delta, miles)}
                {r.percent !== null && (
                  <small>
                    {' '}
                    {sign(r.percent)}
                    {Number(Math.abs(r.percent).toFixed(1))}%
                  </small>
                )}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function Headline({
  rows,
  metric,
  miles,
}: {
  rows: ComparisonRow[];
  metric: string;
  miles: boolean;
}) {
  const r = rows.find((v) => v.metric === metric);
  if (!r || r.delta === null) return null;
  const n = r.delta;
  const wording = (key: string, name: string) => {
    const d = rows.find((v) => v.metric === key)?.delta;
    return d == null
      ? null
      : Math.abs(d) + 's ' + (d < 0 ? 'less' : d > 0 ? 'more' : 'change in') + ' ' + name;
  };
  const split = [wording('moving', 'moving time'), wording('stops', 'stop time')].filter(Boolean);
  return (
    <section className="ac-headline" aria-live="polite">
      <strong>
        {metric === 'elapsed'
          ? n === 0
            ? 'Same elapsed time'
            : Math.abs(n) + 's ' + (n < 0 ? 'faster' : 'slower')
          : sign(n) + amount(r, n, miles) + ' ' + r.source.toLowerCase()}
      </strong>
      {r.percent !== null && (
        <b>
          {Number(Math.abs(r.percent).toFixed(1))}% {n < 0 ? 'less' : n > 0 ? 'more' : 'change in'}{' '}
          {metric === 'elapsed' ? 'elapsed time' : r.source.toLowerCase()}
        </b>
      )}
      {metric === 'elapsed' && (
        <p>
          {split.length === 2 ? split.join(' and ') + '.' : 'Moving and stopped time unavailable.'}
        </p>
      )}
    </section>
  );
}
function Legend() {
  return (
    <span className="ac-legend">
      Elapsed time <span>Moving time</span>
    </span>
  );
}

function ActivityComparisonDialog({
  initialQuery,
  onClose,
}: {
  initialQuery: Query;
  onClose: () => void;
}) {
  const { request, data } = useWorkspace();
  const [q, setQuery] = useState(initialQuery);
  const [miles, setMiles] = useState(data.profile?.units === 'imperial');
  const [view, setView] = useState<'compare' | 'setup' | 'edit'>('compare');
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState(0);
  const [draft, setDraft] = useState<Range>();
  const [preview, setPreview] = useState<Result>();
  const [copied, setCopied] = useState('');
  const editing = view === 'edit';
  const time = chooseTime(q);
  const full = { from: 0, to: q.length };
  const apply = (next: Query) => {
    setQuery(next);
    setCursor(0);
    setResult(undefined);
    setError('');
    setCopied('');
    setView('compare');
  };
  useEffect(() => {
    let active = true;
    void request('activity-records', 'activity-comparison', q).then(
      (r) => {
        if (active) setResult(r);
      },
      () => {
        if (active)
          setError(
            'The selected recordings changed or are unavailable. Close and choose the activities again.',
          );
      },
    );
    return () => {
      active = false;
    };
  }, [q, request]);
  useEffect(() => {
    if (!editing || !draft) return;
    let active = true;
    const change = { ...q, window: draft };
    if (!activityComparisonQuerySchema.safeParse(change).success) {
      setError('Choose at least ' + (time ? '30 seconds.' : '100 metres.'));
      return;
    }
    const timer = setTimeout(
      () =>
        void request('activity-records', 'activity-comparison', change).then(
          (v) => {
            if (active) setPreview(v);
          },
          () => {
            if (active) setError('Could not refresh the interval. Check your selection.');
          },
        ),
      120,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [q, request, draft, editing, time]);
  const selected = editing ? preview : result;
  const pair = selected?.result.pairs[cursor];
  const a = selected?.intervals.find((i) => i.id === q.baselineId),
    b = selected?.intervals.find((i) => i.id === pair?.id);
  const first = result?.intervals.find((i) => i.id === q.baselineId);
  const second = result?.intervals.find((i) => i.id === result.result.pairs[cursor]?.id);
  const rows =
    pair?.rows.filter((r) =>
      ['elapsed', 'moving', 'stops', ...(time ? ['distance'] : [])].includes(r.metric),
    ) ?? [];
  const back = () => {
    setView('compare');
    setError('');
  };
  const size = (q.window?.to ?? q.length) - (q.window?.from ?? 0);
  const editSelection = (r: Range) => {
    setDraft(r);
    setPreview(undefined);
    setError('');
  };
  const chart = result?.plot;
  const canEdit = result?.intervals.length === 2 && !!chart?.length;
  return (
    <Modal
      open
      wide
      focusHeading
      className="ac-dialog"
      title={
        editing ? 'Edit interval' : view === 'setup' ? 'Choose recordings' : 'Compare activities'
      }
      onClose={onClose}
      description={
        editing
          ? label(q.length, time, miles) + ' · ' + q.method
          : first && second
            ? title(second) + ' vs ' + title(first)
            : undefined
      }
    >
      <div className="dialog-body ac-body">
        {error && <p role="alert">{error}</p>}
        {!result && !error && <p role="status">Comparing recordings…</p>}
        {result &&
          first &&
          second &&
          (view === 'setup' ? (
            <Setup q={q} options={result.intervals} onApply={apply} onClose={back} />
          ) : editing && draft && chart ? (
            <div className="ac-edit">
              <p>
                Drag on the chart or set both ends with the cursor. The interval applies to both
                activities.
              </p>
              <Legend />
              <DifferenceChart
                points={chart}
                time={time}
                miles={miles}
                selection={draft}
                onChange={editSelection}
              />
              <div className="ac-bar">
                <strong>{rangeLabel(draft, time, miles)}</strong>
                <span>{label(draft.to - draft.from, time, miles)} selected</span>
              </div>
              {a && b ? (
                <Table a={a} b={b} rows={rows} miles={miles} edit />
              ) : (
                !error && <p role="status">Checking interval…</p>
              )}
              {!!pair?.exclusions.length && <p role="status">{pair.exclusions.join(' ')}</p>}
              <div className="dialog-actions">
                <Button variant="outline" onClick={back}>
                  Cancel
                </Button>
                <Button
                  disabled={!preview || !!pair?.exclusions.length}
                  onClick={() => apply({ ...q, window: draft })}
                >
                  Apply interval
                </Button>
              </div>
            </div>
          ) : (
            a &&
            b &&
            pair && (
              <>
                {result.result.pairs.length > 1 && (
                  <Field label="Compared activity">
                    <NativeSelect
                      value={cursor}
                      onChange={(e) => setCursor(Number(e.target.value))}
                    >
                      {result.result.pairs.map((p, i) => (
                        <option key={p.id} value={i}>
                          {title(result.intervals.find((v) => v.id === p.id)!)}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                )}
                <div className="ac-bar">
                  <div>
                    <h3>
                      {q.method === 'confirmed section'
                        ? 'Confirmed section'
                        : q.method === 'similar gradient'
                          ? 'Similar gradient'
                          : time
                            ? 'Equal time'
                            : 'Equal distance'}
                    </h3>
                    <span>
                      {q.window ? rangeLabel(q.window, time, miles) : label(size, time, miles)}
                      {b.stats?.ascentMeters != null &&
                        ' · ' +
                          Math.round(b.stats.ascentMeters * (miles ? 3.28084 : 1)) +
                          (miles ? ' ft' : ' m') +
                          ' ascent'}
                      {b.gradePercent !== null && ' · ' + b.gradePercent + '% grade'}
                    </span>
                  </div>
                  {canEdit && q.length >= (time ? 60 : 200) && (
                    <div className="ac-halves">
                      {['Full section', 'First half', 'Second half'].map((name, i) => {
                        const w =
                          i === 0
                            ? full
                            : i === 1
                              ? { from: 0, to: q.length / 2 }
                              : { from: q.length / 2, to: q.length };
                        return (
                          <Button
                            key={name}
                            variant="ghost"
                            aria-pressed={
                              (q.window ?? full).from === w.from && (q.window ?? full).to === w.to
                            }
                            onClick={() => apply({ ...q, window: i ? w : undefined })}
                          >
                            {name}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                </div>
                {pair.exclusions.length ? (
                  <section className="ac-error">
                    <h3>Comparison unavailable</h3>
                    <p>{pair.exclusions.join(' ')}</p>
                    {[a, b].map((r) => (
                      <p key={r.id}>
                        {day(r.date)} summary ·{' '}
                        {r.durationSeconds === null
                          ? 'Unknown duration'
                          : timeText(r.durationSeconds)}{' '}
                        ·{' '}
                        {r.distanceMeters === null
                          ? 'Unknown distance'
                          : label(r.distanceMeters, false, miles)}
                      </p>
                    ))}
                  </section>
                ) : (
                  <Headline rows={pair.rows} metric={q.metric} miles={miles} />
                )}
                {canEdit && chart && (
                  <>
                    <div className="ac-bar">
                      <Legend />
                      <Button
                        variant="link"
                        onClick={() => {
                          editSelection(q.window ?? full);
                          setView('edit');
                        }}
                      >
                        <Ruler size={15} />
                        Interval
                      </Button>
                    </div>
                    <DifferenceChart
                      points={chart}
                      time={time}
                      miles={miles}
                      selection={q.window}
                    />
                    <p className="ac-meta">
                      Change from {day(a.date)} · Negative values mean less time.
                    </p>
                  </>
                )}
                <Table a={a} b={b} rows={rows} miles={miles} />
                <div className="ac-bar ac-actions">
                  <span>
                    {[
                      ...new Set(
                        [a, b].map((s) =>
                          activityProviderLabel(
                            s.provider as Parameters<typeof activityProviderLabel>[0],
                          ),
                        ),
                      ),
                    ].join(' / ')}{' '}
                    · {q.sport}
                  </span>
                  <div>
                    <Button variant="outline" onClick={() => apply({ ...q, baselineId: b.id })}>
                      <ArrowLeftRight size={14} />
                      Swap baseline
                    </Button>
                    {result.intervals.length === 2 && (
                      <Button variant="outline" onClick={() => setView('setup')}>
                        Change activity
                      </Button>
                    )}
                  </div>
                </div>
                {pair.reasons.slice(1).map((r) => (
                  <p key={r}>{r}</p>
                ))}
                <details>
                  <summary>
                    <ChevronRight size={16} />
                    Section details <span>{result.matches[cursor]?.status}</span>
                  </summary>
                  {[a, b].map((r) => (
                    <p key={r.id}>
                      {title(r)} · {r.date} · {rangeLabel(r.bounds, time, miles)}{' '}
                      {r.sampleSeconds ? ' · ' + r.sampleSeconds + ' s samples' : ' · GPS'} ·{' '}
                      {r.stats?.excludedSeconds ?? 'Unknown'} s excluded
                    </p>
                  ))}
                  <Table
                    a={a}
                    b={b}
                    rows={pair.rows.filter(
                      (r) => r.metric === 'pace' || (!time && r.metric === 'distance'),
                    )}
                    miles={miles}
                  />
                  {result.limitations.map((l) => (
                    <p key={l}>{l}</p>
                  ))}
                  <div className="ac-actions">
                    <Button variant="outline" onClick={() => setMiles(!miles)}>
                      {miles ? 'Use kilometres' : 'Use miles'}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() =>
                        void navigator.clipboard.writeText(location.origin + result.ownerPath).then(
                          () => setCopied('Link copied'),
                          () => setCopied('Copy unavailable'),
                        )
                      }
                    >
                      {copied || 'Copy link'}
                    </Button>
                  </div>
                </details>
                {q.sensors.length > 0 && (
                  <details>
                    <summary>
                      <ChevronRight size={16} />
                      Sensors &amp; coverage{' '}
                      <span>{q.sensors.map((k) => sensorNames[k]).join(' · ')}</span>
                    </summary>
                    <Table
                      a={a}
                      b={b}
                      rows={pair.rows.filter((r) => q.sensors.some((k) => k === r.metric))}
                      miles={miles}
                    />
                    {q.sensors.map((k) => (
                      <p key={k}>
                        {sensorNames[k]} · {a.sensors[k]?.coveredSeconds ?? '—'} s /{' '}
                        {b.sensors[k]?.coveredSeconds ?? '—'} s covered
                      </p>
                    ))}
                    {result.limitations
                      .filter((l) => /sensor|watts/i.test(l))
                      .map((l) => (
                        <p key={l}>{l}</p>
                      ))}
                  </details>
                )}
              </>
            )
          ))}
      </div>
    </Modal>
  );
}
