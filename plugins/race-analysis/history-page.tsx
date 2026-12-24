import { useEffect, useRef, useState } from 'react';
import {
  raceHistoryFromSearch,
  raceHistoryPath,
  raceTypeLabels,
  type RaceHistoryQuery,
  type RaceHistoryRow,
  type RaceHistoryResult,
  type Activity,
  type Workout,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import {
  Button,
  dateLabel,
  distance,
  useWorkspace,
  calendarAddressForDate,
} from '@athlete-panel/ui';
import { elevation } from '@athlete-panel/ui/format';
import { ImportedActivityDetails } from '../activity-records/public/client';
import { HistoryFilters, resultNames, clockText, unitMeters } from './history-filters';
import { EditionDialog } from './history-edition';
import { MatchDialog } from './match-dialog';
import './history-page.css';

const sources = { watch: 'Watch', owner: 'Owner', official: 'Official', manual: 'Manual' };
function Totals({
  result,
  units,
  season = false,
}: {
  result: RaceHistoryResult;
  units: string;
  season?: boolean;
}) {
  const { access } = result;
  const t = season ? result.seasonTotals : result.totals;
  return (
    <section aria-label={season ? 'Period totals' : 'Filtered totals'} className="rh-summary">
      <dl>
        <div>
          <dt>Races</dt>
          <dd>{t.events}</dd>
        </div>
        <div>
          <dt>Starts</dt>
          <dd>{t.starts}</dd>
        </div>
        <div>
          <dt>Finishes</dt>
          <dd>{t.finished}</dd>
        </div>
        <div>
          <dt>Recorded distance</dt>
          <dd>{distance(t.distanceMeters.value, units)}</dd>
          <small>
            {access.activities || t.distanceMeters.count
              ? t.distanceMeters.count + ' distances'
              : 'Not shared'}
          </small>
        </div>
        <div>
          <dt>Ascent</dt>
          <dd>{t.ascentMeters.value === null ? '—' : elevation(t.ascentMeters.value, units)}</dd>
          <small>{access.activities ? t.ascentMeters.count + ' recordings' : 'Not shared'}</small>
        </div>
      </dl>
      <div className="rh-context">
        <span>
          {t.dnf} DNF · {t.dns} DNS · {t.unknown} without a result
        </span>
        {(Object.keys(sources) as (keyof typeof sources)[])
          .filter((s) => t.times[s].count)
          .map((s) => (
            <span key={s}>
              {sources[s]} time · {clockText(t.times[s].value)} ({t.times[s].count})
            </span>
          ))}
      </div>
    </section>
  );
}

function initialQuery(year: number): RaceHistoryQuery {
  try {
    const query = raceHistoryFromSearch(
      typeof window === 'undefined' ? '' : window.location.search,
    );
    return { year: query.from || query.to ? 'all' : year, ...query };
  } catch {
    return { year };
  }
}
function sharedSelection(query: RaceHistoryQuery) {
  const { scopeFrom: from, scopeTo: to } = query;
  const period =
    from && to ? from + ' – ' + to : from ? 'From ' + from : to ? 'Through ' + to : null;
  return [
    period,
    query.raceIds && 'Selected races',
    query.hideActivities
      ? 'Activities not shared'
      : query.hideManual && 'Manual workouts not shared',
    query.hideResults && 'Results not shared',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function useRaceRecording(setNotice: (message: string) => void) {
  const { read, readRange } = useWorkspace();
  const [selected, select] = useState<{ id: string; date: string }>();
  const [recording, setRecording] = useState<{
    activity: Activity;
    linkedWorkout?: Workout;
    sourceRead: typeof read;
  }>();
  // The calendar range can be years away from this race. Re-read its day on
  // workspace refresh while keeping the open editor mounted for stale-draft recovery.
  useEffect(() => {
    if (!selected) return;
    const { id, date } = selected;
    const controller = new AbortController();
    const { signal } = controller;
    readRange(date, date, signal).then(
      ({ envelope: { state } }) => {
        if (signal.aborted) return;
        const activity = state.activities.find((a) => a.id === id);
        if (activity) {
          setRecording({
            activity,
            sourceRead: read,
            linkedWorkout: state.workouts.find((w) => w.completion?.activityId === id),
          });
        } else {
          select(undefined);
          setNotice(
            'The original activity is unavailable. The review may still contain saved measurements.',
          );
        }
      },
      () => {
        if (signal.aborted) return;
        select(undefined);
        setNotice('Unable to open the recording. Try again.');
      },
    );
    return () => controller.abort();
  }, [selected, read, readRange, setNotice]);
  return {
    recording:
      selected && recording?.activity.id === selected.id
        ? {
            activity: recording.activity,
            linkedWorkout: recording.linkedWorkout,
            sportEditDisabled: recording.sourceRead !== read,
          }
        : undefined,
    selectRecording: (next?: { id: string; date: string }) => {
      setRecording(undefined);
      select(next);
    },
  };
}
export function HistoryPage({ today, races }: { today: string; races: TrainingEvent[] }) {
  const { request, refresh, navigate, data, isMobile } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const year = Number(today.slice(0, 4));
  const [query, setQuery] = useState(() => initialQuery(year));
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [retry, setRetry] = useState(0);
  const [result, setResult] = useState<RaceHistoryResult>();
  const [edition, setEdition] = useState<TrainingEvent>(),
    [matching, setMatching] = useState<string>();
  const { recording, selectRecording } = useRaceRecording(setNotice);
  const [undo, setUndo] = useState<string>();
  const restore = useRef<string | null>(
    typeof window === 'undefined' ? null : (window.history.state?.raceFocus ?? null),
  );
  const years = [
    ...new Set([
      year,
      ...races.filter((r) => r.date <= today).map((r) => Number(r.date.slice(0, 4))),
      ...(typeof query.year === 'number' ? [query.year] : []),
    ]),
  ].sort((a, b) => b - a);
  useEffect(() => {
    let active = true;
    setError('');
    setResult(undefined);
    request('race-analysis', 'race-history', query)
      .then((r) => {
        if (active) setResult(r);
      })
      .catch(() => {
        if (active) setError('Could not load race history. Check your connection and try again.');
      });
    return () => {
      active = false;
    };
  }, [query, request, retry, data.events]);
  useEffect(() => {
    if (!result || !restore.current) return;
    const target = document.getElementById(restore.current);
    if (target) {
      target.focus({ preventScroll: true });
      const top = window.history.state?.raceTop;
      if (typeof top === 'number') window.scrollBy(0, target.getBoundingClientRect().top - top);
      else target.scrollIntoView({ block: 'center' });
    }
    restore.current = null;
  }, [result]);
  function apply(next: RaceHistoryQuery) {
    window.history.replaceState(
      { ...window.history.state, raceFocus: null },
      '',
      raceHistoryPath(next),
    );
    setQuery(next);
  }
  function open(
    id: string,
    focus: string,
    review: boolean | 'record' | 'route' | 'analysis' = false,
  ) {
    window.history.replaceState(
      {
        ...window.history.state,
        raceFocus: focus,
        raceTop: document.getElementById(focus)?.getBoundingClientRect().top,
      },
      '',
      raceHistoryPath(query),
    );
    navigate(
      '/races?race=' +
        id +
        (review === 'analysis'
          ? '&tab=analysis'
          : review === 'route'
            ? '&tab=overview&route=1'
            : review
              ? '&tab=review'
              : '&tab=overview') +
        (review === 'record' ? '&record=1' : '') +
        '&fromHistory=1',
    );
  }
  function redo() {
    setRetry((n) => n + 1);
  }
  function showActivity(r: RaceHistoryRow) {
    setNotice('');
    if (!r.activityId) return;
    if (r.provider === 'manual') {
      navigate(calendarAddressForDate(r.date) + '&workout=' + r.activityId);
      return;
    }
    selectRecording({ id: r.activityId, date: r.date });
  }
  async function undoEdition(id: string) {
    try {
      await request('training', 'undo', { id, idempotencyKey: crypto.randomUUID() });
      setUndo(undefined);
      setNotice('Edition change undone.');
      await refresh();
      redo();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Unable to undo this change.');
    }
  }
  const filters = (
    <HistoryFilters
      key={raceHistoryPath(query)}
      query={query}
      units={units}
      years={years}
      onApply={apply}
    />
  );
  const scoped = sharedSelection(query);
  return (
    <div className="season-workspace race-workspace race-history">
      <header className="season-tools">
        <strong>Races</strong>
        <Button variant="ghost" onClick={() => navigate('/races?tab=season')}>
          Season planner
        </Button>
      </header>
      <div className="rh-title">
        <h1>Race history</h1>
        <Button variant="ghost" onClick={() => apply({ year })}>
          Reset filters
        </Button>
      </div>
      {scoped && <p className="rh-muted">Shared selection · {scoped}</p>}
      {isMobile ? (
        <details className="rh-mobile" key={raceHistoryPath(query)}>
          <summary>
            Filters · {query.year === 'all' ? 'All years' : query.year}
            {query.type ? ' · ' + query.type : ''}
            {query.search ? ' · ' + query.search : ''}
            {query.missing ? ' · Missing ' + query.missing : ''}
            {query.status ? ' · ' + resultNames[query.status] : ''}
          </summary>
          {filters}
        </details>
      ) : (
        filters
      )}
      {notice && (
        <p role="status">
          {notice}{' '}
          {undo && (
            <Button variant="ghost" onClick={() => void undoEdition(undo)}>
              Undo
            </Button>
          )}
        </p>
      )}
      {error ? (
        <p role="alert">
          {error}{' '}
          <Button variant="outline" onClick={redo}>
            Retry
          </Button>
        </p>
      ) : !result ? (
        <p role="status">Loading race history…</p>
      ) : (
        <>
          <Totals result={result} units={units} />
          {result.totals.events !== result.seasonTotals.events && (
            <details className="rh-mobile">
              <summary>All races in this period ({result.seasonTotals.events})</summary>
              <Totals result={result} units={units} season />
            </details>
          )}
          {!result.rows.length ? (
            <section className="rh-empty">
              <h2>No races match these filters</h2>
              <Button variant="outline" onClick={() => apply({ year: 'all' })}>
                Show all years
              </Button>
            </section>
          ) : (
            <div className="rh-list">
              <div aria-hidden className="rh-head">
                <span>Race</span>
                <span>Outcome</span>
                <span>Time</span>
                <span>Distance</span>
                <span>Ascent</span>
                <span>Pace</span>
                <span>Records</span>
              </div>
              {result.rows.map((r) => (
                <HistoryRow
                  key={r.id}
                  r={r}
                  event={result.access.raceResults ? races.find((e) => e.id === r.id) : undefined}
                  units={units}
                  open={open}
                  setMatching={setMatching}
                  showActivity={showActivity}
                  setEdition={setEdition}
                />
              ))}
            </div>
          )}
          {result.pages > 1 && (
            <div className="rh-paging">
              <Button
                variant="outline"
                disabled={result.page <= 1}
                onClick={() => apply({ ...query, page: result.page - 1 })}
              >
                Previous
              </Button>
              <span>
                Page {result.page} of {result.pages}
              </span>
              <Button
                variant="outline"
                disabled={result.page >= result.pages}
                onClick={() => apply({ ...query, page: result.page + 1 })}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
      {edition && (
        <EditionDialog
          race={edition}
          close={() => setEdition(undefined)}
          saved={(id) => {
            setEdition(undefined);
            setNotice('Edition saved.');
            setUndo(id ?? undefined);
            void refresh();
            redo();
          }}
        />
      )}
      {matching && (
        <MatchDialog
          races={races.filter((r) => r.date <= today).reverse()}
          selected={matching}
          onClose={() => {
            setMatching(undefined);
            redo();
          }}
        />
      )}
      {recording && <ImportedActivityDetails {...recording} onClose={() => selectRecording()} />}
    </div>
  );
}

function HistoryRow({
  r,
  event,
  units,
  open,
  setMatching,
  showActivity,
  setEdition,
}: {
  r: RaceHistoryRow;
  event: TrainingEvent | undefined;
  units: string;
  open: (id: string, focus: string, review?: boolean | 'record' | 'route' | 'analysis') => void;
  setMatching: (id: string) => void;
  showActivity: (race: RaceHistoryRow) => void;
  setEdition: (event: TrainingEvent) => void;
}) {
  const focus = 'race-' + r.id;

  return (
    <article className="rh-row" aria-label={r.title + ' ' + r.date}>
      <div className="rh-race">
        <button type="button" className="rh-link" id={focus} onClick={() => open(r.id, focus)}>
          {r.title}
        </button>
        <small>
          {dateLabel(r.date, { day: 'numeric', month: 'short', year: 'numeric' })} ·{' '}
          {raceTypeLabels[r.type]}
        </small>
      </div>
      <div className="rh-status" data-status={r.status}>
        {resultNames[r.status]}
        {r.result?.overallRank && (
          <small>
            {r.result.overallRank}
            {r.result.overallFieldSize ? ' of ' + r.result.overallFieldSize : ''} overall
          </small>
        )}
        {r.best && <small>Best time</small>}
      </div>
      <div>
        <small className="rh-caption">Time</small>
        {clockText(r.timeSeconds)}
        <small>{r.timeSource ? sources[r.timeSource] : ''}</small>
      </div>
      <div>
        <small className="rh-caption">Distance</small>
        {distance(r.distanceMeters, units)}
        {!r.activityId && r.result?.partialDistanceMeters != null && <small>Partial · owner</small>}
      </div>
      <div>
        <small className="rh-caption">Ascent</small>
        {r.ascentMeters === null ? '—' : elevation(r.ascentMeters, units)}
      </div>
      <div>
        <small className="rh-caption">Pace</small>
        {r.paceSecondsPerKm === null
          ? '—'
          : clockText((r.paceSecondsPerKm * unitMeters(units)) / 1000, true) +
            (units === 'imperial' ? ' /mi' : ' /km')}
      </div>
      <div className="rh-links">
        {(r.hasRoute || r.hasActivity) && (
          <button type="button" onClick={() => open(r.id, focus, 'analysis')}>
            Analysis
          </button>
        )}
        {r.hasActivity === null ? (
          <span>Activity not shared</span>
        ) : r.hasActivity ? (
          <button type="button" onClick={() => showActivity(r)}>
            View activity
          </button>
        ) : (
          <button type="button" onClick={() => setMatching(r.id)}>
            Link activity
          </button>
        )}
        {r.hasRoute === null ? (
          <span>Route not shared</span>
        ) : r.hasRoute ? (
          <button type="button" onClick={() => open(r.id, focus, 'route')}>
            View route
          </button>
        ) : (
          <button type="button" onClick={() => setMatching(r.id)}>
            Add route
          </button>
        )}
        {r.status === 'unknown' && (
          <button
            type="button"
            id={'record-' + r.id}
            onClick={() => open(r.id, 'record-' + r.id, 'record')}
          >
            Record result
          </button>
        )}
        {r.reviewed && (
          <button
            type="button"
            id={'review-' + r.id}
            onClick={() => open(r.id, 'review-' + r.id, true)}
          >
            Review
          </button>
        )}
      </div>
      <details className="rh-related">
        <summary>
          {r.edition
            ? r.edition.series +
              ' · ' +
              r.edition.variant +
              ' · ' +
              distance(r.edition.distanceMeters, units)
            : 'Editions'}
          {r.suggestions.length ? ' · Possible matches (' + r.suggestions.length + ')' : ''}
        </summary>
        <p>{r.comparison}</p>
        {r.editions.map((other) => (
          <button type="button" key={other.id} onClick={() => open(other.id, focus)}>
            {other.title} · {other.date}
          </button>
        ))}
        {!!r.suggestions.length && (
          <p>Similar titles only. Confirm the series on each race to link them.</p>
        )}
        {r.suggestions.map((other) => (
          <button type="button" key={other.id} onClick={() => open(other.id, focus)}>
            {other.title} · {other.date}
          </button>
        ))}
        {event && (
          <Button variant="outline" onClick={() => setEdition(event)}>
            {r.edition ? 'Edit edition' : 'Confirm edition'}
          </Button>
        )}
      </details>
    </article>
  );
}
