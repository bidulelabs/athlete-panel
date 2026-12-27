import { PublishedDetails, signedDifference } from './published-details';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Flag, Timer } from 'lucide-react';
import type {
  RaceAnalysis,
  RaceHistoryResult,
  RaceOverviewData,
  RacePlan,
  TrainingEvent,
} from '@athlete-panel/contracts';
import { Button, calendarAddressForDate, distance, useWorkspace } from '@athlete-panel/ui';
import { elevation } from '@athlete-panel/ui/format';
import { ImportedActivityDetails } from '../activity-records/public/client';
import { usePendingRaces } from './history-pending';
import { useRaceRecording } from './history-page';
import { resultNames, clockText, unitMeters } from './history-filters';
import { RecordingSummary } from './match-dialog';
import { nextPreparationAction, raceOverview } from './overview-model';
import type { RaceDestination } from './race-tabs';

type Props = {
  race: TrainingEvent;
  today: string;
  analysis: RaceAnalysis;
  plan?: RacePlan;
  children: ReactNode;
  onOpen: (tab: RaceDestination) => void;
  onRecord: () => void;
  onMatch: () => void;
};

function RaceProposals({
  raceId,
  lookup,
}: {
  raceId: string;
  lookup: ReturnType<typeof usePendingRaces>;
}) {
  const { navigate } = useWorkspace();
  const pending = lookup.items?.get(raceId) ?? [];
  if (lookup.checking) return <p role="status">Checking for pending race proposals…</p>;
  if (lookup.failed)
    return (
      <p role="alert">
        Could not load race proposals.{' '}
        <Button variant="link" onClick={lookup.retry}>
          Retry proposals
        </Button>
      </p>
    );
  if (!pending.length) return null;
  return (
    <section aria-label="Pending race proposals" className="overview-proposals">
      <strong>Awaiting approval</strong>
      {pending.map((p, index) => (
        <div key={p.id}>
          <span id={'review-' + p.id}>
            {p.labels.join(' + ')}
            {!p.title &&
              pending.some(
                (other) => other.id !== p.id && other.labels.join() === p.labels.join(),
              ) &&
              ' · ' + (index + 1)}
            {p.title && ' · ' + p.title}
          </span>
          <Button
            variant="outline"
            aria-describedby={'review-' + p.id}
            onClick={() => navigate('/agent?proposal=' + p.id + '&returnRace=' + raceId)}
          >
            Review proposal <ArrowRight size={14} />
          </Button>
        </div>
      ))}
    </section>
  );
}

const source = {
  official: 'Official time',
  owner: 'Elapsed time · owner',
  watch: 'Watch time',
  manual: 'Manual time',
};
const direction = (s: number) =>
  s === 0 ? 'equal' : clockText(Math.abs(s)) + (s > 0 ? ' longer' : ' shorter');

function RecordingFacts({
  a,
  units,
}: {
  a: NonNullable<RaceOverviewData['recording']>;
  units: string;
}) {
  const pace = a.paceSecondsPerKm;
  return (
    <>
      {' '}
      {a.distanceMeters != null && (
        <div>
          <dt>Recorded distance</dt>
          <dd>{distance(a.distanceMeters, units)}</dd>
        </div>
      )}
      {a.ascentMeters != null && (
        <div>
          <dt>Ascent</dt>
          <dd>{elevation(a.ascentMeters, units)}</dd>
        </div>
      )}
      {pace != null && (
        <div>
          <dt>Recorded pace</dt>
          <dd>
            {clockText((pace * unitMeters(units)) / 1000, true)}{' '}
            {units === 'imperial' ? '/mi' : '/km'}
          </dd>
        </div>
      )}
    </>
  );
}
function TimeComparison({
  result: r,
  recording: a,
}: {
  result: NonNullable<RaceOverviewData['result']>;
  recording: RaceOverviewData['recording'];
}) {
  return (
    <>
      {r.watchDifferenceSeconds != null && (
        <p>
          Watch duration · {clockText(a?.durationSeconds ?? null)} ·{' '}
          {direction(r.watchDifferenceSeconds)} compared with official time ·{' '}
          {signedDifference(r.watchDifferenceSeconds)}
        </p>
      )}
      {r.forecastDifferenceSeconds != null && (
        <p>
          Pre-race forecast · {clockText(r.forecastSeconds ?? null)} · Finish{' '}
          {direction(r.forecastDifferenceSeconds)}
        </p>
      )}
      {r.snapshot === 'afterStart' && (
        <p className="race-hint">Plan saved after the start. No pre-race comparison.</p>
      )}
      {r.snapshot === 'unknown' && (
        <p className="race-hint">Plan capture time could not be verified against the start.</p>
      )}
    </>
  );
}

function Actuals({ view, units }: { view: RaceOverviewData; units: string }) {
  const { result: r, recording: a } = view;
  if (!r) return null;
  if (r.status === 'dns') return r.published ? <PublishedDetails summary={r.published} /> : null;

  return (
    <>
      {(r.timeSource || a || r.partialDistanceMeters != null) && (
        <dl className="season-stats overview-actuals">
          {r.timeSource && (
            <div>
              <dt>
                <Timer />
                {source[r.timeSource]}
              </dt>
              <dd>{clockText(r.timeSeconds ?? null)}</dd>
            </div>
          )}
          {r.partialDistanceMeters != null && (
            <div>
              <dt>Partial distance</dt>
              <dd>{distance(r.partialDistanceMeters, units)}</dd>
            </div>
          )}
          {a && <RecordingFacts a={a} units={units} />}
        </dl>
      )}
      <TimeComparison result={r} recording={a} />
      {r.published && <PublishedDetails summary={r.published} />}
    </>
  );
}

function PreparationSummary({
  view,
  units,
  onOpen,
}: {
  view: RaceOverviewData;
  units: string;
  onOpen: Props['onOpen'];
}) {
  const p = view.preparation!;
  const day = view.state === 'raceDay';
  const action = nextPreparationAction(p, view.state);
  return (
    <div className="overview-lead">
      <div>
        <h2>
          {day ? 'Race day' : 'Race preparation'}
          {p.startTime && ' · ' + p.startTime + ' start'}
        </h2>
        {p.target && <p>Target · {p.target}</p>}
        {p.needsReview ? (
          <p className="race-data-notice">
            Check the plan against the current course and target before using it.
          </p>
        ) : (
          <>
            {p.openingEffort && <p>Opening effort · {p.openingEffort}</p>}
            {day && p.firstStation && (
              <p>
                First station · {p.firstStation.name} at{' '}
                {distance(p.firstStation.distanceMeters, units)}
              </p>
            )}
            {p.finish && (
              <p>
                Expected finish · {clockText(p.finish.seconds)} · Range{' '}
                {clockText(p.finish.lowSeconds)} – {clockText(p.finish.highSeconds)}
              </p>
            )}
            {view.type === 'road' && (
              <p className="race-hint">
                {p.briefingWritten ? 'Briefing saved' : 'No briefing yet'} ·{' '}
                {p.pacingWritten ? 'Pacing saved' : 'No pacing yet'}
              </p>
            )}
          </>
        )}
      </div>
      <div className="overview-actions">
        <Button
          variant={day && action.tab !== 'race-card' ? 'outline' : 'default'}
          onClick={() => onOpen(action.tab)}
        >
          {action.label}
          <ArrowRight size={15} />
        </Button>
        {p.raceCard && action.tab !== 'race-card' && (
          <Button variant="outline" onClick={() => onOpen('race-card')}>
            Race card
          </Button>
        )}
      </div>
    </div>
  );
}

function Readings({
  waiting,
  view,
  history,
  units,
  onMatch,
  onRecord,
  onOpen,
}: Pick<Props, 'onMatch' | 'onRecord' | 'onOpen'> & {
  waiting: { result: boolean; link: boolean };
  view: RaceOverviewData;
  history: RaceHistoryResult;
  units: string;
}) {
  const { navigate } = useWorkspace();
  const [notice, setNotice] = useState('');
  const { recording, selectRecording } = useRaceRecording(setNotice);
  const row = history.rows[0];
  const dns = view.result?.status === 'dns';
  const openActivity = () => {
    if (!row?.activityId || row.provider === 'watch' || dns) return;
    if (row.provider === 'manual')
      navigate(calendarAddressForDate(row.date) + '&workout=' + row.activityId);
    else selectRecording({ id: row.activityId, date: row.date });
  };
  useEffect(() => {
    const url = new URL(location.href);
    const key = ['activity', 'match'].find((k) => url.searchParams.get(k) === '1');
    if (!key || dns || !row) return;
    url.searchParams.delete(key);
    window.history.replaceState(window.history.state, '', url);
    if (key === 'match') onMatch();
    else openActivity();
  });
  const reviewed = view.state === 'reviewed';
  return (
    <>
      <div className="overview-lead">
        <div>
          <h2>
            {reviewed
              ? resultNames[view.result!.status]
              : view.state === 'raceDay'
                ? 'After your race'
                : waiting.result
                  ? 'No saved result'
                  : 'Awaiting result'}
          </h2>
          {row?.provider === 'watch' && !dns && (
            <p className="race-hint">Saved watch measurements · original activity unavailable</p>
          )}
          {!reviewed && waiting.result && (
            <p className="race-hint">Only a confirmed result counts toward your season totals.</p>
          )}
          {!reviewed && !waiting.result && (
            <p className="race-hint">
              {row?.hasActivity
                ? 'Confirm the outcome separately from the recording.'
                : 'You can record a result without an activity.'}
            </p>
          )}
        </div>
        <div className="overview-actions">
          {reviewed ? (
            <Button onClick={() => onOpen('review')}>
              Open review
              <ArrowRight size={15} />
            </Button>
          ) : (
            !waiting.result && (
              <Button onClick={onRecord}>
                <Flag size={15} />
                Record result
              </Button>
            )
          )}
          {!dns &&
            (row?.activityId && row.provider !== 'watch' ? (
              <Button variant="outline" onClick={openActivity}>
                View activity
              </Button>
            ) : (
              !waiting.link && (
                <Button variant="outline" onClick={onMatch}>
                  Find activity
                </Button>
              )
            ))}
        </div>
      </div>
      <Actuals view={view} units={units} />
      {!dns && <RecordingSummary raceId={view.raceId} />}
      {notice && <p role="status">{notice}</p>}
      {recording && <ImportedActivityDetails {...recording} onClose={() => selectRecording()} />}
    </>
  );
}

function useOverviewHistory(race: TrainingEvent, today: string) {
  const { request, data } = useWorkspace();

  const [history, setHistory] = useState<RaceHistoryResult>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const past = race.date <= today;
  const units = data.profile?.units ?? 'metric';
  const saved = data.raceReviews.find((r) => r.eventId === race.id);
  const conflict = !!saved && (saved.raceDate !== race.date || !past);
  useEffect(() => {
    if (!past || conflict) return;
    let active = true;
    setFailed(false);
    setHistory((current) => (current?.rows[0]?.date === race.date ? current : undefined));
    request('race-analysis', 'race-history', { raceIds: [race.id], year: 'all' }).then(
      (result) => {
        if (!active) return;
        const row = result.rows[0];
        if (row?.id === race.id && row.date === race.date) setHistory(result);
        else setFailed(true);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [past, conflict, race.id, race.date, request, data, retry, today]);
  return { history, failed, units, conflict, past, retryRead: () => setRetry((n) => n + 1) };
}

export function OverviewPanel({
  race,
  today,
  analysis,
  plan,
  children,
  onOpen,
  onMatch,
  onRecord,
}: Props) {
  const lookup = usePendingRaces(race.id);
  const items = lookup.items?.get(race.id) ?? [];
  const waiting = {
    result: lookup.checking || items.some((p) => p.kinds.includes('raceResult')),
    link: lookup.checking || items.some((p) => p.kinds.includes('raceLink')),
  };
  const heading = useRef<HTMLElement>(null);
  const { history, failed, units, conflict, past, retryRead } = useOverviewHistory(race, today);
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.get('fromAgent') === '1') {
      url.searchParams.delete('fromAgent');
      window.history.replaceState(window.history.state, '', url);
      heading.current?.focus();
    }
  }, []);
  const view = raceOverview({
    race,
    today,
    history: past ? history : undefined,
    conflict,
    planning: { analysis, plan, adjustments: true },
  });
  const ready = !past || !!history || conflict;
  return (
    <section className="race-overview" aria-label="Race overview" tabIndex={-1} ref={heading}>
      <RaceProposals raceId={race.id} lookup={lookup} />
      {view.dateConflict ? (
        <div className="overview-lead" role="status">
          The race and its saved review have inconsistent dates. Check the race date before editing.
          <Button onClick={() => onOpen('review')}>Check saved review</Button>
        </div>
      ) : failed && past ? (
        <p role="alert">
          Race results could not be loaded.{' '}
          <Button variant="outline" onClick={retryRead}>
            Retry result
          </Button>
        </p>
      ) : !ready ? (
        <p role="status">Loading race results…</p>
      ) : (
        <>
          {view.preparation && <PreparationSummary view={view} units={units} onOpen={onOpen} />}
          {past && history && (
            <Readings
              waiting={waiting}
              view={view}
              history={history}
              units={units}
              onMatch={onMatch}
              onOpen={onOpen}
              onRecord={onRecord}
            />
          )}
        </>
      )}
      {ready && !view.dateConflict && view.type === 'trail' && (
        <CourseDetails view={view} available={!!(analysis.course || plan)}>
          {children}
        </CourseDetails>
      )}
    </section>
  );
}

function CourseDetails({
  view,
  available,
  children,
}: {
  view: RaceOverviewData;
  available: boolean;
  children: ReactNode;
}) {
  if (view.preparation && !view.preparation.needsReview) return children;
  if (!available) return null;
  return (
    <details className="overview-plan">
      <summary>Course and preparation</summary>
      <p className="race-hint">
        {view.preparation
          ? 'Check the plan before relying on these estimates.'
          : 'Current plan and course estimates. See Review for the saved race-day plan.'}
      </p>
      {children}
    </details>
  );
}
