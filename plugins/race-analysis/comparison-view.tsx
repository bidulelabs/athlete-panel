import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  Link2,
  SlidersHorizontal,
} from 'lucide-react';
import { Button, NativeSelect, useWorkspace } from '@athlete-panel/ui';
import {
  comparisonFromSearch,
  comparisonMetricSchema,
  raceComparisonPath,
  type RaceComparison,
  type RaceComparisonQuery,
} from '@athlete-panel/contracts';
import { displayUnits } from './trace-display';
import { resultNames } from './history-filters';
import { ComparisonPicker, raceDate, description } from './comparison-picker';
import { ComparisonDetail, Coverage } from './comparison-detail';
import { Measurements, formatted } from './comparison-table';
import './comparison.css';

type Query = RaceComparisonQuery;
function Summary({ data, update }: { data: RaceComparison; update: (q: Query) => void }) {
  const { data: workspace } = useWorkspace();
  const u = displayUnits(workspace.profile?.units === 'imperial');
  const { races, result } = data;
  const q = data.evidence.query;
  const [focus, setFocus] = useState('');
  const a = races.find((r) => r.id === result.baselineId)!;
  const pair = result.pairs.find((p) => p.id === focus) ?? result.pairs[0]!;
  const b = races.find((r) => r.id === pair.id)!;
  const labels = [a, b].map((r) =>
    a.date.slice(0, 4) === b.date.slice(0, 4) ? raceDate(r) : r.date.slice(0, 4),
  );
  function baseline(id: string) {
    setFocus(id === b.id ? a.id : b.id);
    update({ ...q, baselineId: id });
  }
  const essential = pair.rows.filter(
    (r) =>
      ['official', 'watch', 'manual', 'owner'].includes(r.metric) &&
      (r.baseline != null || r.value != null),
  );
  const fallback = pair.rows.filter((r) => ['elapsed', 'partial'].includes(r.metric));
  const lead = essential.length ? essential : fallback;
  const metrics = pair.rows.filter((r) => comparisonMetricSchema.safeParse(r.metric).success);
  const [more, expand] = useState(false);
  const other = pair.rows.filter((r) => !lead.includes(r));
  const metricRow = pair.rows.find((r) => r.metric === q.metric);
  const caption = (r: typeof a) =>
    raceDate(r) + (races.some((x) => x !== r && r.date === x.date) ? ' · ' + r.title : '');
  const full = [a, b].every(
    (r) =>
      r.status === 'finished' &&
      r.effort &&
      !r.effort.partial &&
      r.effort.totals.movingSeconds !== null,
  );
  return (
    <>
      <div className="rc-line rc-selection">
        <div>
          <h2>
            {a.title}
            {a.title !== b.title && ' / ' + b.title}
          </h2>
          <p>
            {description(a, u)}{' '}
            <span className="rc-match" data-confirmed={pair.match === 'same course'}>
              {pair.match === 'same course' && <CheckCircle2 />}
              {pair.match[0]!.toUpperCase() + pair.match.slice(1)}
            </span>
          </p>
        </div>
        <div className="rc-controls rc-select">
          <label>
            Baseline
            <NativeSelect value={a.id} onChange={(e) => baseline(e.target.value)}>
              {races.map((r) => (
                <option key={r.id} value={r.id}>
                  {caption(r)}
                </option>
              ))}
            </NativeSelect>
          </label>
          <Button
            variant="outline"
            aria-label="Swap baseline"
            size="icon"
            onClick={() => baseline(b.id)}
          >
            <ArrowLeftRight />
          </Button>
          <label>
            Compare with
            <NativeSelect
              value={b.id}
              onChange={(e) =>
                e.target.value === a.id ? baseline(b.id) : setFocus(e.target.value)
              }
            >
              {races.map((r) => (
                <option key={r.id} value={r.id}>
                  {caption(r)}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>
      </div>
      {pair.match !== 'same course' && (
        <p className="rc-warning">
          {description(b, u)} · {pair.reasons.join(' · ')}. Compare facts only outside verified
          sections.
        </p>
      )}
      {pair.exclusions
        .filter((x) => !x.startsWith('Course differs') && !x.startsWith('Unmatched'))
        .map((x) => (
          <p className="rc-warning" key={x}>
            {x}
          </p>
        ))}
      {lead.length ? (
        <Measurements rows={lead} main u={u} labels={labels} />
      ) : (
        <p>No comparable time available. Review the measurements below.</p>
      )}
      <div className="rc-line rc-more">
        <Button variant="ghost" aria-expanded={more} onClick={() => expand(!more)}>
          <ChevronDown /> {more ? 'Fewer' : 'More'} measurements
        </Button>
        <small>
          {a.status === b.status && a.status === 'finished'
            ? 'Both finished'
            : resultNames[a.status] + ' / ' + resultNames[b.status]}
          {full
            ? ' · Full timing'
            : a.effort?.partial || b.effort?.partial
              ? ' · Partial timing'
              : ''}
        </small>
      </div>
      {races.length >= 3 && (
        <section>
          <h2>Trend</h2>
          {result.trend.length ? (
            <table className="rc-table">
              <thead>
                <tr>
                  <th>Race</th>
                  <th>{metricRow?.source ?? q.metric}</th>
                </tr>
              </thead>
              <tbody>
                {result.trend.map((t) => (
                  <tr key={t.id}>
                    <th>
                      {t.date} · {races.find((r) => r.id === t.id)?.title}
                    </th>
                    <td>{formatted({ ...t, metric: q.metric }, t.value, u)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>Three eligible finishes are needed for a trend.</p>
          )}
        </section>
      )}
      {(more || races.length >= 3) && (
        <div className="rc-line">
          <label>
            Focus metric
            <NativeSelect
              value={q.metric}
              onChange={(e) =>
                update({ ...q, metric: comparisonMetricSchema.parse(e.target.value) })
              }
            >
              {!metrics.includes(metricRow!) && (
                <option value={q.metric}>{q.metric} · unavailable</option>
              )}
              {metrics.map((r) => (
                <option key={r.metric} value={r.metric}>
                  {r.source}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>
      )}
      {(more || (metricRow && !lead.includes(metricRow))) && (
        <>
          <Measurements rows={more ? other : [metricRow!]} u={u} labels={labels} />
          <p>{data.method[0]}</p>
          <div className="rc-grid">
            {[a, b].map((r) => {
              const source = result.sources.find((s) => s.id === r.id)!;
              return (
                <div key={r.id}>
                  <a href={source.ownerPath}>
                    {r.title} · {raceDate(r)}
                  </a>
                  <small>
                    {source.coverage} · {r.available.join(' · ')}
                  </small>
                  {r.effort && <Coverage effort={r.effort} />}
                </div>
              );
            })}
          </div>
          <small>
            Comparison v{result.version} · {pair.reasons.join(' · ')}
          </small>
        </>
      )}
      <ComparisonDetail
        key={a.id + b.id}
        data={data}
        races={[a, b]}
        pair={pair}
        u={u}
        labels={labels}
      />
    </>
  );
}

export function ComparisonView({ seed }: { seed: string }) {
  const { request } = useWorkspace();
  const [query, setQuery] = useState<Query | undefined>(
    () => comparisonFromSearch(location.search).data,
  );
  const [editing, edit] = useState(!!seed);
  const [response, show] = useState<{ query: Query; data: RaceComparison }>();
  const loaded = response?.data;
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [copy, setCopy] = useState('');
  const path = query ? raceComparisonPath(query) : '';
  useEffect(() => {
    if (!query) return;
    let active = true;
    void request('race-analysis', 'race-comparison', query)
      .then((r) => {
        if (active) show({ query, data: r });
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [query, request, attempt]);
  function update(q: Query) {
    window.history.replaceState(window.history.state, '', raceComparisonPath(q));
    if (editing) show(undefined);
    edit(false);
    setCopy('');
    fail(false);
    setQuery(q);
  }
  async function copyLink() {
    const url = new URL(loaded?.ownerPath ?? path, location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopy('Owner link copied');
    } catch {
      setCopy(url);
    }
  }
  const pending = !!query && !failed && response?.query !== query;
  return (
    <section className="rc" id="rc-start">
      <a className="rc-back" href="/races?history=1">
        <ArrowLeft /> Race history
      </a>
      <div className="rc-line rc-heading">
        <h1>Compare races</h1>
        {loaded && !editing && !failed && !pending && (
          <div className="rc-controls">
            <Button variant="ghost" onClick={copyLink}>
              <Link2 /> Copy link
            </Button>
            <Button variant="outline" onClick={() => edit(true)}>
              <SlidersHorizontal /> Edit races
            </Button>
          </div>
        )}
      </div>
      {copy && <p role="status">{copy}</p>}
      {editing ? (
        <ComparisonPicker
          seed={seed}
          initial={loaded?.races ?? []}
          baseline={query?.baselineId ?? seed}
          cancel={loaded ? () => edit(false) : undefined}
          run={(raceIds, baselineId) =>
            update({
              ...query,
              raceIds,
              baselineId,
              metric: query?.metric ?? 'official',
              includeSensors: query?.includeSensors ?? !query,
              detail: query?.detail ?? 'splits',
            })
          }
        />
      ) : failed || !query ? (
        <div role="alert">
          <p>
            Couldn’t open this comparison. If a race was removed, revise the selection in Race
            history.
          </p>
          {query && (
            <Button
              variant="outline"
              onClick={() => {
                fail(false);
                retry((n) => n + 1);
              }}
            >
              Retry
            </Button>
          )}{' '}
          <a href="/races?history=1">Revise selection</a>
        </div>
      ) : (
        <div aria-busy={pending}>
          {pending && <p role="status">Comparing races…</p>}
          {loaded && <Summary data={loaded} update={update} />}
        </div>
      )}
    </section>
  );
}
