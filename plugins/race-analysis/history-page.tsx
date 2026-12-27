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

import { PastRaceDialog } from './past-race-dialog';
import { Totals, sources } from './history-summary';
import { usePendingRaces, type PendingAction } from './history-pending';

function initialQuery(year: number): RaceHistoryQuery {
  try {
    const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
    params.delete('fromRun');
    params.delete('correctPastRace');
    const query = raceHistoryFromSearch(params.toString());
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
    query.hideResults
      ? 'Result metrics not shared'
      : query.hideStructured
        ? 'Official details not shared'
        : query.hidePublished && 'Published evidence not shared',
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
  const [adding, setAdding] = useState<{ activity?: string; correction?: string } | undefined>(
    () => {
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams(window.location.search);
      const activity = params.get('fromRun'),
        correction = params.get('correctPastRace');
      return activity ? { activity } : correction ? { correction } : undefined;
    },
  );
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [retry, setRetry] = useState(0);
  const [result, setResult] = useState<RaceHistoryResult>();
  const latest = useRef<RaceHistoryResult | null>(null);
  const pending = usePendingRaces(result);
  const [edition, setEdition] = useState<TrainingEvent>(),
    [matching, setMatching] = useState<{ id: string; track?: boolean }>();
  const { recording, selectRecording } = useRaceRecording(setNotice);
  const [undo, setUndo] = useState<string>();
  const restore = useRef<string | null>(
    typeof window === 'undefined' ? null : (window.history.state?.raceFocus ?? null),
  );
  useEffect(() => {
    function follow(event: PopStateEvent) {
      if (!new URLSearchParams(window.location.search).has('history')) return;
      restore.current = window.history.state?.raceFocus ?? (!event.isTrusted ? 'rh-return' : null);
      setQuery(initialQuery(year));
    }
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, [year]);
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
    // Returning from another plugin can refresh the workspace after the first
    // history response. Carry focus through that second read as well.
    const activeElement = document.activeElement;
    if (!restore.current && activeElement?.closest('.rh-row') && activeElement.id)
      restore.current = activeElement.id;
    latest.current = null;
    setResult(undefined);
    request('race-analysis', 'race-history', query)
      .then((r) => {
        if (!active) return;
        latest.current = r;
        setResult(r);
      })
      .catch(() => {
        if (active) setError('Could not load race history. Check your connection and try again.');
      });
    return () => {
      active = false;
    };
  }, [query, request, retry, data.events]);
  useEffect(() => {
    // A workspace refresh can start another read in the very commit that
    // rendered this result. Keep the saved target for the replacement row.
    if (
      !result ||
      result !== latest.current ||
      !restore.current ||
      (restore.current.startsWith('proposal-') && pending.checking)
    )
      return;
    const target =
      document.getElementById(restore.current) ??
      document.getElementById(window.history.state?.raceFallback ?? '') ??
      document.getElementById('rh-return');
    const details = target?.closest('details');
    if (details) details.open = true;
    if (target) {
      target.focus({ preventScroll: true });
      const top = restore.current === 'rh-return' ? undefined : window.history.state?.raceTop;
      if (typeof top === 'number') window.scrollBy(0, target.getBoundingClientRect().top - top);
      else target.scrollIntoView({ block: 'center' });
    }
    restore.current = null;
  }, [result, pending.checking]);
  function apply(next: RaceHistoryQuery) {
    window.history.replaceState(
      { ...window.history.state, raceFocus: null },
      '',
      raceHistoryPath(next),
    );
    setQuery(next);
  }
  function remember(focus: string) {
    window.history.replaceState(
      {
        ...window.history.state,
        raceFocus: focus,
        raceFallback: document.getElementById(focus)?.closest('article')?.querySelector('.rh-link')
          ?.id,
        raceTop: document.getElementById(focus)?.getBoundingClientRect().top,
      },
      '',
      raceHistoryPath(query),
    );
  }
  function reset(season: RaceHistoryQuery['year']) {
    const {
      scopeFrom,
      scopeTo,
      raceIds,
      hideManual,
      hideActivities,
      hideResults,
      hideStructured,
      hidePublished,
    } = query;
    apply({
      year: season,
      scopeFrom,
      scopeTo,
      raceIds,
      hideManual,
      hideActivities,
      hideResults,
      hideStructured,
      hidePublished,
    });
  }
  function follow(path: string, focus: string) {
    remember(focus);
    navigate(path.startsWith('/agent?proposal=') ? path + '&fromHistory=1' : path);
  }
  function open(
    id: string,
    focus: string,
    review: boolean | 'record' | 'route' | 'analysis' = false,
  ) {
    remember(focus);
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
      follow(calendarAddressForDate(r.date) + '&workout=' + r.activityId, 'activity-' + r.id);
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
        <div className="rh-context">
          <Button variant="ghost" onClick={() => reset(year)}>
            Reset filters
          </Button>
          <Button onClick={() => setAdding({})}>Add past race</Button>
        </div>
      </div>
      {adding && (
        <PastRaceDialog
          start={adding}
          today={today}
          changed={redo}
          close={() => {
            setAdding(undefined);
            window.history.replaceState(window.history.state, '', raceHistoryPath(query));
          }}
        />
      )}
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
          <Totals result={result} units={units} onFilter={follow} />
          {pending.checking && <p role="status">Checking for pending race proposals…</p>}
          {pending.failed && (
            <p role="alert">
              Could not load race proposals.{' '}
              <Button variant="link" onClick={pending.retry}>
                Retry proposals
              </Button>
            </p>
          )}
          {result.totals.events !== result.seasonTotals.events && (
            <details className="rh-mobile">
              <summary>All races in this period ({result.seasonTotals.events})</summary>
              <Totals result={result} units={units} season />
            </details>
          )}
          {!result.rows.length ? (
            <section className="rh-empty">
              <h2 id="rh-return" tabIndex={-1}>
                {!races.some((r) => r.date <= today) && !scoped
                  ? 'No past races yet'
                  : 'No races match these filters'}
              </h2>
              {races.some((r) => r.date <= today) || scoped ? (
                <Button variant="outline" onClick={() => reset('all')}>
                  {scoped ? 'Show shared period' : 'Show all years'}
                </Button>
              ) : (
                <p>Past race entries appear here from your calendar.</p>
              )}
            </section>
          ) : (
            <div
              className="rh-list"
              id="rh-return"
              tabIndex={-1}
              aria-label="Matching races"
              role="region"
            >
              <div aria-hidden className="rh-head">
                <span>Race</span>
                <span>Outcome</span>
                <span>Time</span>
                <span>Distance</span>
                <span>Ascent</span>
                <span>Watch pace</span>
                <span>Next action</span>
              </div>
              {result.rows.map((r) => (
                <HistoryRow
                  key={r.id}
                  r={r}
                  event={result.access.raceResults ? races.find((e) => e.id === r.id) : undefined}
                  units={units}
                  open={open}
                  follow={follow}
                  proposal={pending.items?.get(r.id)}
                  checking={pending.checking}
                  missing={query.missing}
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
          selected={matching.id}
          manageTrack={matching.track}
          onClose={() => {
            setMatching(undefined);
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
  follow,
  proposal,
  checking,
  missing,
  showActivity,
  setEdition,
}: {
  r: RaceHistoryRow;
  event: TrainingEvent | undefined;
  units: string;
  open: (id: string, focus: string, review?: boolean | 'record' | 'route' | 'analysis') => void;
  setMatching: (value: { id: string; track?: boolean }) => void;
  follow: (path: string, focus: string) => void;
  proposal?: PendingAction[];
  checking: boolean;
  missing?: RaceHistoryQuery['missing'];
  showActivity: (race: RaceHistoryRow) => void;
  setEdition: (event: TrainingEvent) => void;
}) {
  const focus = 'race-' + r.id;

  const actionId = 'next-' + r.id;
  const watch = r.recording?.source === 'watch' ? r.recording : undefined;
  const manual = r.recording?.source === 'manual';
  const reported =
    r.status === 'dnf' &&
    r.recording?.distanceMeters == null &&
    r.result?.partialDistanceMeters != null;
  const manage = () => setMatching({ id: r.id, track: true });
  const link = () => setMatching({ id: r.id });
  const pending = proposal ?? [];
  const canLink =
    !!r.missing?.includes('activity') && !pending.some((p) => p.kinds.includes('raceLink'));
  const canRecord =
    r.status === 'unknown' &&
    !r.dateConflict &&
    !pending.some((p) => p.kinds.includes('raceResult'));
  const primary = checking
    ? 'View race'
    : r.dateConflict
      ? 'Check review'
      : missing === 'route' && r.missing?.includes('route')
        ? 'Manage GPS track'
        : missing === 'activity' && canLink
          ? 'Link activity'
          : canRecord
            ? 'Record result'
            : canLink
              ? 'Link activity'
              : 'View race';
  function next() {
    switch (primary) {
      case 'Check review':
        return open(r.id, actionId, true);
      case 'Manage GPS track':
        return manage();
      case 'Link activity':
        return link();
      case 'Record result':
        return open(r.id, actionId, 'record');
      default:
        return open(r.id, actionId);
    }
  }
  return (
    <article
      className="rh-row"
      data-pending={pending.length > 0 || undefined}
      aria-label={r.title + ' ' + r.date}
    >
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
        {r.result?.genderRank && (
          <small>
            {r.result.genderRank}
            {r.result.genderFieldSize ? ' of ' + r.result.genderFieldSize : ''}{' '}
            {r.result.genderLabel ?? 'gender'}
          </small>
        )}
        {r.result?.categoryRank && (
          <small>
            {r.result.categoryRank}
            {r.result.categoryFieldSize ? ' of ' + r.result.categoryFieldSize : ''}{' '}
            {r.result.categoryLabel ?? 'category'}
          </small>
        )}
        {r.best && <small>Best time</small>}
        {pending.length > 0 && <small className="rh-waiting">Awaiting approval</small>}
      </div>
      <div>
        <small className="rh-caption">Time</small>
        {clockText(r.timeSeconds)}
        <small>{r.timeSource ? sources[r.timeSource] : ''}</small>
      </div>
      <div>
        <small className="rh-caption">Distance</small>
        {distance(r.distanceMeters, units)}
        {reported ? <small>Partial · owner</small> : manual && <small>Manual</small>}
      </div>
      <div>
        <small className="rh-caption">Ascent</small>
        {r.ascentMeters === null ? '—' : elevation(r.ascentMeters, units)}
        {manual && r.ascentMeters != null && <small>Manual</small>}
      </div>
      <div>
        <small className="rh-caption">Watch pace</small>
        {watch?.paceSecondsPerKm == null
          ? '—'
          : clockText((watch.paceSecondsPerKm * unitMeters(units)) / 1000, true) +
            (units === 'imperial' ? ' /mi' : ' /km')}
      </div>
      <div className="rh-links">
        <div className="rh-waiting-action">
          <small id={actionId + '-label'} hidden={!pending[0]}>
            {pending[0]?.labels.join(' + ')}
            {pending.some((p, i) => i > 0 && p.labels.join() === pending[0]!.labels.join()) &&
              ' · 1'}
          </small>
          <button
            className="rh-primary"
            type="button"
            id={actionId}
            aria-describedby={pending[0] ? actionId + '-label' : undefined}
            onClick={() =>
              pending[0] ? follow('/agent?proposal=' + pending[0].id, actionId) : next()
            }
          >
            {pending[0] ? 'Review proposal' : primary}
          </button>
        </div>
        <button
          type="button"
          className="rh-compare"
          id={'compare-' + r.id}
          onClick={() => follow('/races?choose=' + r.id, 'compare-' + r.id)}
        >
          Compare
        </button>
        {pending.slice(1).map((item, index) => {
          const target = 'proposal-' + r.id + '-' + item.id;
          return (
            <div key={item.id} className="rh-waiting-action">
              <small id={target + '-label'}>
                {item.labels.join(' + ')}
                {pending.some((p) => p.id !== item.id && p.labels.join() === item.labels.join()) &&
                  ' · ' + (index + 2)}
              </small>
              <button
                className="rh-primary"
                type="button"
                id={target}
                aria-describedby={target + '-label'}
                onClick={() => follow('/agent?proposal=' + item.id, target)}
              >
                Review proposal
              </button>
            </div>
          );
        })}
      </div>
      <details className="rh-actions">
        <summary aria-label={'More actions for ' + r.title}>More actions</summary>
        <div className="rh-extra">
          {r.hasActivity === null ? (
            <p>Activity and GPS details not shared.</p>
          ) : (
            <p>
              {r.provider === 'watch' ? (
                'Saved watch snapshot. Original activity unavailable.'
              ) : r.status === 'dns' && r.hasActivity ? (
                'Linked activity excluded from DNS volume.'
              ) : r.hasActivity ? (
                manual ? (
                  'Manual activity linked.'
                ) : (
                  <>
                    {'Watch summary linked'}
                    {watch?.durationSeconds != null ? ' · ' + clockText(watch.durationSeconds) : ''}
                    .
                  </>
                )
              ) : r.status === 'dns' ? (
                'Did not start.'
              ) : (
                'No activity linked.'
              )}{' '}
              {r.track === 'recorded'
                ? 'Recorded GPS path attached.'
                : r.track === 'courseCopy'
                  ? 'Planned course copy only. No recorded GPS path.'
                  : r.status !== 'dns'
                    ? 'No recorded GPS path attached. Check availability in Manage GPS track.'
                    : ''}
            </p>
          )}
          <div className="rh-options">
            {r.hasActivity && r.provider !== 'watch' && (
              <button type="button" id={'activity-' + r.id} onClick={() => showActivity(r)}>
                View activity
              </button>
            )}
            {canLink && (pending.length > 0 || primary !== 'Link activity') && (
              <button type="button" onClick={link}>
                Link activity
              </button>
            )}
            {r.track &&
              (r.status !== 'dns' || r.hasActivity || r.hasRoute) &&
              (pending.length > 0 || primary !== 'Manage GPS track') && (
                <button type="button" onClick={manage}>
                  Manage GPS track
                </button>
              )}
            {r.hasRoute && (
              <button
                type="button"
                id={'route-' + r.id}
                onClick={() => open(r.id, 'route-' + r.id, 'route')}
              >
                {r.track === 'courseCopy' ? 'View course copy' : 'View route'}
              </button>
            )}
            {(r.hasRoute || r.hasActivity) && (
              <button
                type="button"
                id={'analysis-' + r.id}
                onClick={() => open(r.id, 'analysis-' + r.id, 'analysis')}
              >
                Analysis
              </button>
            )}
            {canRecord && (pending.length > 0 || primary !== 'Record result') && (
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
            <button
              type="button"
              id={'calendar-' + r.id}
              onClick={() => follow(calendarAddressForDate(r.date), 'calendar-' + r.id)}
            >
              Open calendar
            </button>
          </div>
          {(event || r.edition || !!r.suggestions.length) && (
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
              {(r.edition || r.suggestions.length > 0) && <p>{r.comparison}</p>}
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
          )}
        </div>
      </details>
    </article>
  );
}
