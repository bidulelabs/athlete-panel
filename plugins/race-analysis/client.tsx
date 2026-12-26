'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Flag, Upload, Layers, ChevronDown, CalendarDays, FileText } from 'lucide-react';
import {
  Button,
  EmptyState,
  ErrorMessage,
  NativeSelect,
  PageHeader,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  calendarAddressForDate,
  dateLabel,
  distance,
  duration,
  useAction,
  useConfirm,
  useDraftNavigation,
  useTabInAddress,
  type PluginPageProps,
  type ExtensionSelection,
} from '@athlete-panel/ui';
import {
  racePriorityLabels,
  raceTypeLabels,
  type CyclingPacingPlan,
  type RaceAnalysis,
  type RacePlan,
} from '@athlete-panel/contracts';
import { ContextEditor } from '../athlete/public/client';
import { todayInTimeZone } from '../training/public/shared';
import { CourseRoute, ElevationProfile, nearestCoursePoint } from './course-figures';
import { stretchWithin, type Stretch } from './cursor-stats';
import { UploadDialog } from './upload-dialog';
import { NextRaceEntry } from './next-race-entry';
import { ReferenceEfforts } from './reference-efforts';
import { Preparation } from './preparation';
import { PreparationSections } from './preparation-sections';
import { RaceCard } from './race-card-tab';
import { RaceDay } from './race-day-tab';
import { RaceReviewTab } from './race-review-tab';
import { PacingTab } from './pacing-tab';
import {
  destinationOpening,
  openingFromSearch,
  isCyclingRace,
  isRoadRace,
  raceTabsFor,
  renamedRaceTabs,
  reviewTabIsOpen,
  tabOrFirst,
  type PreparationSection,
  type RaceDestination,
} from './race-tabs';
import { ComparisonView } from './comparison-view';
import { HistoryPage } from './history-page';
import { useAddressValue, useWorkspace } from '@athlete-panel/ui';
import { SeasonPlanner } from './season-block';
import { useRaceAction, useRaceAnalysis } from './use-analysis';
import {
  analysisWithPacingEstimate,
  estimateCourse,
  estimateFromPlan,
  planForRevision,
} from './estimate';
import { unsavedEditsSentence } from './forecast-lines';
import { useCyclingPacing } from './use-cycling-pacing';
import { SectionList } from './section-list';
import { endsOf, sectionsFromEnds, type SectionDraft } from './section-layout';
import { adjustedEstimate, stationArrivals } from './race-day';
import { effortAndWeatherText, finishTime, elevationLabel, terrainNames } from './presentation';
import { PlanRace, RaceDateLinks, RaceOverview, Stops, arrivalText } from './race-overview';
import { RecordingAnalysis } from './recording-analysis';
import { OverviewPanel } from './overview-panel';
import { daysToRaceText } from './race-season';
import { MatchDialog, RecordingSummary } from './match-dialog';
import './race-analysis.css';
import './race-workspace.css';

function revealStation() {
  requestAnimationFrame(() => {
    const target = document.querySelector<HTMLElement>('.race-workspace .course-stop');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  });
}
type CourseCursor = { index: number } | { meters: number };
type TerrainDraft = SectionDraft & { terrain: number; revision: number };
type EditorChange = (dirty: boolean, busy: boolean) => void;
type ReferenceChange = (fromRevision: number, toRevision: number) => void;
const dateWithYear = { day: 'numeric', month: 'short', year: 'numeric' } as const;
export function AnalysisView({
  cursor,
  onCursor,
  onRaceDay,
  value,
  request,
  reload,
  loading,
  loadError,
  units,
  racePlan,
  draft,
  setDraft,
  onReferenceChanged,
  onEditorChange,
  pacing,
  plan,
}: {
  cursor: CourseCursor;
  onCursor: (cursor: CourseCursor) => void;
  onRaceDay: (stationId?: string) => void;
  value: RaceAnalysis;
  request: PluginPageProps['request'];
  reload: () => Promise<RaceAnalysis | null>;
  loading: boolean;
  loadError: string | null;
  units: string;
  racePlan: RacePlan | undefined;
  draft: TerrainDraft | null;
  setDraft: (draft: TerrainDraft | null) => void;
  onReferenceChanged: ReferenceChange;
  onEditorChange: EditorChange;
  /** The race's pacing plan for a cycling race, null for any other type. */
  pacing: ReturnType<typeof useCyclingPacing> | null;
  /** The plan itself, already checked against this course's revision by the race view. */
  plan: CyclingPacingPlan | null;
}) {
  const [upload, setUpload] = useState<'course' | 'reference' | null>(null);
  const [notice, setNotice] = useState('');
  const { busy, error, setError, run } = useRaceAction(reload);
  const dirty = draft !== null;
  useDraftNavigation(() => dirty, busy);
  useLayoutEffect(() => {
    onEditorChange(dirty, busy);
    return () => onEditorChange(false, false);
  }, [dirty, busy, onEditorChange]);
  const terrain = draft?.terrain ?? value.terrain,
    sectionTerrain = draft?.sectionTerrain ?? value.sectionTerrain,
    ends = draft?.ends ?? endsOf(value.sections);
  const track = value.course?.analysis ?? null;
  const sections = useMemo(
    () => (draft && track ? sectionsFromEnds(track.points, draft.ends) : value.sections),
    [draft, track, value.sections],
  );
  const preview = useMemo(
    () =>
      draft
        ? estimateCourse(track && { ...track, sections }, terrain, sectionTerrain, value.references)
        : value,
    [draft, track, sections, terrain, sectionTerrain, value],
  );
  // A cycling race is planned in watts, so its finish comes from the pacing plan and not from
  // a fit on past running efforts, which it can never have: `pacing` is null for every other
  // race type. The race view loads the plan so that this tab, Preparation, Race day,
  // nutrition and the scenarios all read one finish instead of none at all.
  const planEstimate = useMemo(
    () => (pacing ? estimateFromPlan(plan, track) : null),
    [pacing, plan, track],
  );
  const estimate = pacing ? planEstimate : preview.estimate;
  const displayPace = (estimate?.paceSecondsPerKm ?? 0) * (units === 'imperial' ? 1.609344 : 1);
  const lastPointIndex = (track?.points.length ?? 1) - 1;
  const chosen =
    'index' in cursor
      ? Math.min(lastPointIndex, cursor.index)
      : track
        ? nearestCoursePoint(track, cursor.meters)
        : 0;
  const setSelected = (index: number) => onCursor({ index });
  const day = stationArrivals(
    adjustedEstimate(estimate, racePlan ?? { weatherPercent: 0, effortPercent: 0 }),
    sections,
    racePlan ?? { stations: [], startTime: null, finishCutoff: null },
  );
  const arrival = day.stations.find(
    (item) =>
      !item.beyondCourse &&
      track &&
      ('meters' in cursor
        ? item.station.distanceMeters === cursor.meters
        : nearestCoursePoint(track, item.station.distanceMeters) === chosen),
  );
  const stop = arrival?.station;
  const [stretch, setStretch] = useState<Stretch | null>(null);
  const stretchOnCourse = stretchWithin(stretch, lastPointIndex);
  const onSaved = async (fromRevision: number, toRevision: number) => {
    if (upload === 'course') {
      setDraft(null);
      setStretch(null);
      setSelected(0);
    }
    const saved = await reload();
    if (upload === 'reference') onReferenceChanged(fromRevision, toRevision);
    setNotice(saved ? 'Course analysis saved.' : 'Saved. Reload the analysis to see the result.');
  };
  function saveTerrain() {
    setNotice('');
    void run(async () => {
      await request('race-analysis', 'settings', {
        raceId: value.race.id,
        expectedRevision: draft?.revision ?? value.revision,
        idempotencyKey: crypto.randomUUID(),
        terrain,
        sections: ends,
        sectionTerrain,
      });
      setDraft(null);
      await reload();
      setNotice('Changes saved. Estimate updated.');
    });
  }
  return (
    <div className="race-analysis" aria-busy={loading || busy}>
      <PageHeader
        title="Course"
        actions={
          <Button
            variant={value.course ? 'outline' : 'default'}
            onClick={() => setUpload('course')}
            disabled={loading || busy}
          >
            <Upload size={15} />
            {value.course ? 'Replace GPX' : 'Upload GPX'}
          </Button>
        }
      />
      {value.course && (
        <p className="race-file-meta">
          {value.course.filename} · {value.course.analysis.pointCount.toLocaleString('en')} points ·
          Saved version {value.revision}
        </p>
      )}
      {loadError && (
        <div className="race-recovery" role="alert">
          <p>{loadError} The last loaded analysis is shown below.</p>
          <Button variant="outline" onClick={() => void reload()} disabled={loading}>
            Reload saved data
          </Button>
        </div>
      )}
      {notice && (
        <p className="race-notice" role="status">
          {notice}
        </p>
      )}
      {!track ? (
        <EmptyState
          icon={<Flag size={25} />}
          title="See what the course asks of you"
          action={<Button onClick={() => setUpload('course')}>Choose a GPX file</Button>}
        >
          Upload the race route to see distance, climbing and its elevation profile.{' '}
          {pacing
            ? 'Pacing then works out the power to hold on each section, and the finish time it implies.'
            : 'Add past efforts when you are ready for a personal estimate.'}
        </EmptyState>
      ) : (
        <>
          {stop && arrival && (
            <section className="course-stop" tabIndex={-1}>
              <header className="season-line">
                <div>
                  <h3>{stop.name}</h3>
                  <p>
                    {distance(stop.distanceMeters, units)} ·{' '}
                    {racePlan?.startTime ? 'Arrival' : 'Elapsed'} {arrivalText(arrival)} · Stop{' '}
                    {duration(stop.stopSeconds)}
                  </p>
                </div>
                <Button variant="outline" onClick={() => onRaceDay(stop.id)}>
                  Edit station
                </Button>
              </header>
              {draft && <p>Preview with unsaved course edits</p>}
              {stop.action && <p>{stop.action}</p>}
              <p>
                {[stop.water && 'Water', stop.food, stop.dropBag.length > 0 && 'Drop bag']
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </section>
          )}
          <div className="season-split course-explorer">
            <div>
              {' '}
              <CourseRoute
                track={track}
                stations={day.stations.map((item) => item.station.distanceMeters)}
                selected={chosen}
                onSelect={setSelected}
                units={units}
                stretch={stretchOnCourse}
              />
              {track.warnings.length > 0 && (
                <div className="race-data-notice" role="status">
                  {track.warnings.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                </div>
              )}
              <ElevationProfile
                track={track}
                selected={chosen}
                onSelect={setSelected}
                units={units}
                estimate={estimate}
                sections={sections}
                stretch={stretchOnCourse}
                onStretch={setStretch}
              />
            </div>
            <aside>
              {draft && <p className="race-notice">Arrival times reflect unsaved course edits.</p>}
              <Stops
                day={day}
                plan={racePlan}
                units={units}
                onDay={() => onRaceDay()}
                selected={stop?.distanceMeters ?? -1}
                onStation={(meters) => {
                  onCursor({ meters });
                  setStretch(null);
                  revealStation();
                }}
              />
            </aside>
          </div>
          <section className="race-estimate" aria-label="Finish estimate">
            <div className="race-kicker">
              {draft ? 'Preview · unsaved changes' : 'Your estimated finish time'}
            </div>
            {estimate ? (
              <>
                <strong className="race-finish">{finishTime(estimate.seconds)}</strong>
                <p className="race-range">
                  Planning range {finishTime(estimate.lowSeconds)}–
                  {finishTime(estimate.highSeconds)}
                </p>
                {effortAndWeatherText(racePlan) && (
                  <p className="race-hint">Before effort and weather</p>
                )}
                <p className="race-hint">
                  {estimate.source === 'pacing-plan'
                    ? 'From your pacing plan in watts · moving time'
                    : `From ${estimate.referenceCount} of your past efforts · moving time`}
                </p>
              </>
            ) : pacing ? (
              // Asking a cyclist for running or hiking efforts is the wrong question: a
              // cycling race has no usable references and never will, since a reference
              // above 30 km/h is rejected. Its finish comes from Pacing or from nowhere.
              <>
                <h2 className="race-estimate-empty">This race is planned in watts</h2>
                {(pacing.value?.reasons ?? []).map((reason) => (
                  <p className="race-hint" key={reason}>
                    {reason}
                  </p>
                ))}
                <p className="race-hint">
                  The finish time for a cycling race comes from the Pacing tab, not from past
                  running efforts.
                </p>
              </>
            ) : (
              <>
                <h2 className="race-estimate-empty">A few past efforts will make this yours</h2>
                {preview.estimateReasons.map((reason) => (
                  <p className="race-hint" key={reason}>
                    {reason}
                  </p>
                ))}
                <Button variant="outline" onClick={() => setUpload('reference')}>
                  Add a past effort
                </Button>
              </>
            )}
            <dl className="race-metrics">
              <div>
                <dt>Distance</dt>
                <dd>{distance(track.distanceMeters, units)}</dd>
              </div>
              <div>
                <dt>Smoothed climbing</dt>
                <dd>{elevationLabel(track.ascentMeters, units)}</dd>
              </div>
              <div>
                <dt>Terrain</dt>
                <dd>
                  {terrain} / 5 <small>{terrainNames[terrain - 1]}</small>
                </dd>
              </div>
            </dl>
            <details className="race-measurement-note">
              <summary>Why does climbing differ from the GPX?</summary>
              <p>
                Raw gain: {elevationLabel(track.rawAscentMeters, units)}. We sample height every 25
                m, then take a median over five points to reduce GPS spikes. These measurements are
                approximate; no external elevation service is used.
              </p>
            </details>
          </section>
          <section className="race-terrain" aria-labelledby="race-terrain-title">
            <div>
              <h2 id="race-terrain-title">How technical is the terrain?</h2>
              <p className="race-hint">
                Each terrain level adds an illustrative 3.5% of base time, independently of slope.{' '}
                {estimate?.harderTerrainSeconds !== null &&
                estimate?.harderTerrainSeconds !== undefined
                  ? `One level harder adds about ${Math.round(estimate.harderTerrainSeconds / 60)} minutes in this model.`
                  : 'Choose the footing and technical difficulty.'}
              </p>
            </div>
            <div className="race-terrain-options" role="group" aria-label="Overall terrain">
              {terrainNames.map((name, i) => (
                <Button
                  key={name}
                  variant={terrain === i + 1 ? 'default' : 'outline'}
                  aria-pressed={terrain === i + 1}
                  onClick={() =>
                    setDraft({
                      terrain: i + 1,
                      ends,
                      sectionTerrain,
                      revision: draft?.revision ?? value.revision,
                    })
                  }
                  disabled={busy}
                >
                  <strong>{i + 1}</strong>
                  <span>{name}</span>
                </Button>
              ))}
            </div>
          </section>
          <details className="race-disclosure">
            <summary>
              <span>Section by section</span>
              <small>Terrain and estimated time for each part</small>
            </summary>
            <div className="race-disclosure-body">
              <p className="race-hint">
                {track.sectionLayout === 'terrain'
                  ? 'Suggested sections follow the terrain: one per climb, descent or flat stretch.'
                  : 'Suggested sections are consecutive 5 km parts.'}{' '}
                Move an end, split or merge sections to match how you will race. Local terrain
                overrides the overall level. Choosing a suggestion again clears the terrain set per
                section.
              </p>
              <SectionList
                sections={sections}
                draft={{ ends, sectionTerrain }}
                terrain={terrain}
                suggestedLimits={track.sections.map(({ toMeters }) => toMeters)}
                courseMeters={track.distanceMeters}
                showsKind={track.sectionLayout === 'terrain'}
                sectionSeconds={estimate?.sectionSeconds}
                units={units}
                busy={busy}
                onSelect={(section) =>
                  setSelected(
                    Math.max(
                      0,
                      track.points.findIndex((p) => p.distanceMeters >= section.fromMeters),
                    ),
                  )
                }
                onChange={(next) =>
                  setDraft({ terrain, ...next, revision: draft?.revision ?? value.revision })
                }
              />
            </div>
          </details>
          {draft && (
            <div className="race-save-bar">
              <span>
                {draft.revision !== value.revision
                  ? `Saved version ${value.revision} has changed. Your draft is retained; choose Discard changes to start again from the latest values.`
                  : 'Changes are a preview until saved.'}
              </span>
              <Button
                variant="outline"
                onClick={() => {
                  setDraft(null);
                  setError(null);
                }}
                disabled={busy}
              >
                Discard changes
              </Button>
              <Button onClick={saveTerrain} disabled={busy}>
                {busy ? 'Saving…' : 'Save terrain'}
              </Button>
            </div>
          )}
          <ErrorMessage error={error} />
        </>
      )}
      {/* For a cycling race the references are not the way in: an empty list is the normal
          state, so it neither opens this by itself nor asks for efforts that would do nothing.
          Its body is then the model rows alone, so before a plan exists there is nothing to
          disclose and the whole block is left out rather than opened on an empty panel. */}
      {(!pacing || estimate) && (
        <details
          className="race-disclosure race-method"
          open={!track || (!pacing && value.references.length === 0)}
        >
          <summary>
            <span>How we worked this out</span>
            <small>
              {value.references.length
                ? `${value.references.length} past ${value.references.length === 1 ? 'effort' : 'efforts'} and model assumptions`
                : pacing
                  ? 'Model assumptions'
                  : 'Add reference efforts for a personal estimate'}
            </small>
          </summary>
          <div className="race-disclosure-body">
            {estimate && (
              <>
                <dl className="race-model">
                  <div>
                    <dt>Fitted flat pace</dt>
                    <dd>
                      {Math.floor(Math.round(displayPace) / 60)}:
                      {String(Math.round(displayPace) % 60).padStart(2, '0')} /{' '}
                      {units === 'imperial' ? 'mi' : 'km'}
                    </dd>
                  </div>
                  {/* A plan in watts fits neither of these: its model is power against
                    duration. The rows are left out rather than shown as zero. */}
                  {estimate.climbSecondsPer100m !== null && (
                    <div>
                      <dt>Climbing cost</dt>
                      <dd>
                        {Math.round(
                          estimate.climbSecondsPer100m * (units === 'imperial' ? 0.3048 : 1),
                        )}{' '}
                        s / 100 {units === 'imperial' ? 'ft' : 'm'}
                      </dd>
                    </div>
                  )}
                  {estimate.fatiguePerHour !== null && (
                    <div>
                      <dt>Slowdown</dt>
                      <dd>{Math.round(estimate.fatiguePerHour * 100)}% / hour</dd>
                    </div>
                  )}
                </dl>
                <ul className="race-assumptions">
                  {estimate.explanations.map((explanation) => (
                    <li key={explanation}>{explanation}</li>
                  ))}
                </ul>
              </>
            )}
            {/* Past efforts are GPX and FIT files of this course run or hiked, which is how a trail
              race is estimated. A cycling race is planned in watts on Pacing and reads none of
              them, so offering the upload here would ask a cyclist for something that cannot
              move their finish time. */}
            {!pacing && (
              <ReferenceEfforts
                value={{ ...value, references: preview.references }}
                request={request}
                units={units}
                reload={reload}
                onAdd={() => setUpload('reference')}
                onReferenceChanged={onReferenceChanged}
              />
            )}
          </div>
        </details>
      )}
      {upload && (
        <UploadDialog
          value={value}
          purpose={upload}
          onClose={() => setUpload(null)}
          onSaved={onSaved}
          reload={reload}
        />
      )}
    </div>
  );
}
function SelectedRace({
  today,
  onMatch,
  renderSelector,
  chooseRace,
  switchingDisabled,
  raceId,
  onPreparationChange,
  onCourseChange,
  onPacingChange,
  preparationDirty,
  undoing,
  ...props
}: PluginPageProps & {
  today: string;
  onMatch: () => void;
  renderSelector: (dateLinks: React.ReactNode) => React.ReactNode;
  chooseRace: (id: string, season?: boolean) => Promise<void>;
  switchingDisabled: boolean;
  raceId: string;
  onPreparationChange: EditorChange;
  onCourseChange: EditorChange;
  onPacingChange: EditorChange;
  preparationDirty: boolean;
  undoing: ReturnType<typeof useAction>;
}) {
  const { value, error, loading, reload } = useRaceAnalysis(raceId, props.request);
  const pacingState = useCyclingPacing(
    raceId,
    props.request,
    isCyclingRace(props.data.events.find((event) => event.id === raceId) ?? {}),
  );
  const [courseDraft, setCourseDraft] = useState<TerrainDraft | null>(null);
  // Only advance across our own reference-only edits, never a competing course edit.
  const keepDraftAfterReferenceChange: ReferenceChange = (fromRevision, toRevision) =>
    setCourseDraft((current) =>
      current?.revision === fromRevision ? { ...current, revision: toRevision } : current,
    );
  const selectedRace = props.data.events.find((event) => event.id === raceId)!;
  const roadRace = isRoadRace(selectedRace);
  const cyclingRace = isCyclingRace(selectedRace);
  // One plan per cycling race, loaded here so every tab shows the same finish time.
  const pacing = cyclingRace ? pacingState : null;
  // Course and pacing share one revision on `race_analysis.courses`: saving terrain or
  // sections bumps it, and so does saving the pacing setup. Reloading only the side that
  // saved left the other holding a revision the server had already moved past, so the next
  // save there was refused as stale, and targets solved for a replaced course stayed on
  // screen. Every mutation below reloads both, and the course analysis is what it answers
  // with, because that is what the callers read.
  const reloadPacing = pacingState.reload;
  // `keepDraft` reaches the pacing side: storing a forecast is not saving the entries, so a
  // reload that followed one must leave what is typed and unsaved exactly where it is.
  const reloadAll = useCallback(
    async (options?: { keepDraft?: boolean }) => {
      const [analysis, plan] = await Promise.all([reload(), reloadPacing(options)]);
      if (!analysis || !cyclingRace) return analysis;
      // Callers read the finish off what this returns — the scenarios recompute their
      // replacement preview from it — so it carries the cycling projection too. Returning the
      // stored analysis alone handed them an estimate of null after every reload, which is
      // the running answer a cycling race cannot have.
      return analysisWithPacingEstimate(analysis, plan);
    },
    [reload, reloadPacing, cyclingRace],
  );
  const hasReview = props.data.raceReviews.some((review) => review.eventId === raceId);
  const reviewIsOpen = reviewTabIsOpen(selectedRace.date, today, hasReview);
  const [cursor, onCursor] = useState<CourseCursor>({ index: 0 });
  const [station, setStation] = useState<string>();
  const raceTabs = raceTabsFor(selectedRace, reviewIsOpen);
  // A direct course link or calendar shortcut still opens Course. The top-level route starts on Overview.
  const [landing] = useState(
    () => typeof window === 'undefined' || !new URLSearchParams(window.location.search).has('race'),
  );
  const canAnalyze = selectedRace.date <= today;
  const link = props.data.raceLinks.find((l) => l.eventId === raceId);
  const tabs = useMemo(
    () =>
      landing
        ? ([
            'overview',
            ...(canAnalyze ? ['analysis' as const] : []),
            ...raceTabs,
            'season',
          ] as const)
        : ([
            ...raceTabs,
            'overview',
            ...(canAnalyze ? ['analysis' as const] : []),
            'season',
          ] as const),
    [raceTabs, landing, canAnalyze],
  );
  const [chosenTab, setTab] = useTabInAddress(tabs, renamedRaceTabs);
  const tab = tabs.some((t) => t === chosenTab) ? chosenTab : tabs[0];
  const [opening] = useState(() =>
    openingFromSearch(typeof window === 'undefined' ? '' : window.location.search),
  );
  const [preparationSection, setPreparationSection] = useState<PreparationSection | null>(
    opening.section,
  );
  const [record, setRecord] = useState(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('record') === '1',
  );
  const [cardOpen, setCardOpen] = useState(opening.card);
  const targetInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const followAddress = () => {
      const requested = openingFromSearch(window.location.search);
      if (requested.section) setPreparationSection(requested.section);
      setCardOpen(requested.card);
    };
    window.addEventListener('popstate', followAddress);
    return () => window.removeEventListener('popstate', followAddress);
  }, []);
  const go = (destination: RaceDestination) => {
    const target = destinationOpening(destination);
    setStation(undefined);
    setTab(tabOrFirst(raceTabs, target.tab));
    if (target.section) setPreparationSection(target.section);
    setCardOpen(target.card);
    if (!target.section && (tab === 'overview' || tab === 'season'))
      requestAnimationFrame(() =>
        document.querySelector('.race-workspace .season-hero')?.scrollIntoView({ block: 'start' }),
      );
  };
  const reviewDraft = () => {
    go('preparation');
    requestAnimationFrame(() => {
      targetInput.current?.focus({ preventScroll: true });
      targetInput.current?.scrollIntoView({ block: 'center' });
    });
  };
  const hero = (
    <div className="season-hero">
      {renderSelector(
        (!value || tab !== 'season') && (
          <RaceDateLinks data={props.data} date={selectedRace.date} />
        ),
      )}
      {value &&
        selectedRace.date <= today &&
        tab !== 'season' &&
        tab !== 'review' &&
        tab !== 'analysis' &&
        tab !== 'overview' && (
          <Button
            variant="outline"
            disabled={undoing.busy}
            onClick={() => {
              setRecord(true);
              go('review');
            }}
          >
            {hasReview ? 'Edit result' : 'Record result'}
          </Button>
        )}
      {value && !roadRace && tab !== 'season' && tab !== 'analysis' && tab !== 'overview' && (
        <Button aria-label="Race card" disabled={undoing.busy} onClick={() => go('race-card')}>
          <FileText size={16} />
          <span>Race card</span>
        </Button>
      )}
    </div>
  );
  if (!value)
    return (
      <>
        {hero}
        <div className="race-analysis">
          <PageHeader title="Course analysis" />
          {error ? (
            <div role="alert">
              <p>{error}</p>
              <Button variant="outline" onClick={() => void reloadAll()}>
                Try again
              </Button>
            </div>
          ) : (
            <div role="status" aria-label="Loading course analysis">
              <Skeleton className="race-loading" />
              <p>Loading course analysis…</p>
            </div>
          )}
        </div>
      </>
    );
  const racePlan = props.data.racePlans.find((candidate) => candidate.eventId === value.race.id);
  // A plan is solved for one course revision. Where the two have drifted apart — another
  // tab saved, or one of the two fetches landed either side of a save — the targets belong
  // to a course that no longer exists, so the race shows no finish rather than a wrong one.
  const pacingPlan = planForRevision(pacing?.value, value.revision);
  // Overview, Scenarios, Race day and Review read the finish and its reasons off the
  // analysis. For a cycling race that analysis carries no estimate at all and reasons that
  // ask for running or hiking efforts, which no cyclist can supply — so they are given the
  // plan's finish and the plan's own reasons instead of two different answers for one race.
  const effectiveAnalysis = pacing ? analysisWithPacingEstimate(value, pacing.value) : value;
  const estimateWithEffortAndWeather = adjustedEstimate(effectiveAnalysis.estimate, {
    effortPercent: racePlan?.effortPercent ?? 0,
    weatherPercent: racePlan?.weatherPercent ?? 0,
  });
  return (
    <>
      {hero}
      {selectedRace.date <= today &&
        tab !== 'season' &&
        tab !== 'analysis' &&
        tab !== 'overview' && <RecordingSummary raceId={raceId} />}
      <Tabs
        value={tab}
        onValueChange={(next) => {
          undoing.setError(null);
          setStation(undefined);
          setTab(next as typeof tab);
          setCardOpen(false);
        }}
      >
        <div className="season-nav">
          <TabsList className="workspace-tabs race-tabs" aria-label="Race views">
            <TabsTrigger value="overview" disabled={undoing.busy}>
              Overview
            </TabsTrigger>
            {canAnalyze && (
              <TabsTrigger value="analysis" disabled={undoing.busy}>
                Analysis
              </TabsTrigger>
            )}
            {!roadRace && (
              <TabsTrigger value="course" disabled={undoing.busy}>
                Course
              </TabsTrigger>
            )}
            {cyclingRace && (
              <TabsTrigger value="pacing" disabled={undoing.busy}>
                Pacing
              </TabsTrigger>
            )}
            <TabsTrigger value="preparation" disabled={undoing.busy}>
              Preparation
            </TabsTrigger>
            {!roadRace && (
              <TabsTrigger
                value="race-day"
                disabled={undoing.busy}
                onClick={() => setCardOpen(false)}
              >
                Race day
              </TabsTrigger>
            )}
            {reviewIsOpen && (
              <TabsTrigger value="review" disabled={undoing.busy}>
                Review
              </TabsTrigger>
            )}
            <TabsTrigger
              aria-label="Season planner"
              className="season-planner-tab"
              value="season"
              disabled={undoing.busy}
            >
              <Layers size={15} />
              <span>
                Season<span className="season-full-label"> planner</span>
              </span>
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value={tab}>
          {tab === 'analysis' && (
            <>
              <Button asChild variant="outline">
                <a aria-label="Compare races" href={'/races?choose=' + raceId}>
                  Compare
                </a>
              </Button>
              <RecordingAnalysis
                key={[raceId, link?.id, link?.revision].join('-')}
                raceId={raceId}
                onMatch={onMatch}
              />
            </>
          )}
          {tab === 'overview' && (
            <OverviewPanel
              race={selectedRace}
              today={today}
              plan={racePlan}
              analysis={effectiveAnalysis}
              onOpen={go}
              onRecord={() => {
                setRecord(true);
                go('review');
              }}
              onMatch={onMatch}
            >
              <RaceOverview
                cycling={cyclingRace}
                value={effectiveAnalysis}
                plan={racePlan}
                units={props.data.profile?.units ?? 'metric'}
                request={props.request}
                onOpen={go}
                onGear={() => {
                  go('race-day');
                  requestAnimationFrame(() =>
                    document.getElementById('race-gear-title')?.scrollIntoView({ block: 'center' }),
                  );
                }}
                onCourse={(meters) => {
                  onCursor({ meters });
                  go('course');
                }}
              />
            </OverviewPanel>
          )}
          {tab === 'season' && (
            <SeasonPlanner
              data={props.data}
              selectedRace={selectedRace}
              course={value.course}
              today={today}
              disabled={switchingDisabled}
              onSelect={(id) => void chooseRace(id, true)}
              onOpen={(destination) => {
                if (destination === 'overview') setTab('overview');
                else go(destination);
              }}
            />
          )}

          {(tab === 'course' || courseDraft) && (
            <div hidden={tab !== 'course'}>
              <AnalysisView
                pacing={pacing}
                plan={pacingPlan}
                cursor={cursor}
                onCursor={onCursor}
                onRaceDay={(id) => {
                  go('race-day');
                  setStation(id);
                }}
                draft={courseDraft}
                setDraft={setCourseDraft}
                onEditorChange={onCourseChange}
                onReferenceChanged={keepDraftAfterReferenceChange}
                value={value}
                request={props.request}
                reload={reloadAll}
                loading={loading}
                loadError={error}
                units={props.data.profile?.units ?? 'metric'}
                racePlan={racePlan}
              />
            </div>
          )}
          {tab === 'pacing' && (
            <PacingTab
              raceId={raceId}
              request={props.request}
              units={props.data.profile?.units ?? 'metric'}
              onEditorChange={onPacingChange}
              onOpenCourse={() => go('course')}
              pacing={pacingState}
              reloadAll={reloadAll}
              courseRevision={value.revision}
            />
          )}
          {tab === 'race-day' ? (
            cardOpen ? (
              <RaceCard
                preparationDirty={preparationDirty}
                race={value.race}
                course={value.course}
                sections={value.sections}
                estimate={estimateWithEffortAndWeather}
                data={props.data}
                request={props.request}
                onOpenTab={go}
              />
            ) : (
              <RaceDay
                initialStation={station}
                onStationReturn={(meters) => {
                  if (meters != null) onCursor({ meters });
                  go('course');
                  revealStation();
                }}
                onReviewDraft={preparationDirty ? reviewDraft : undefined}
                race={value.race}
                course={value.course}
                sections={value.sections}
                estimate={estimateWithEffortAndWeather}
                estimateReasons={effectiveAnalysis.estimateReasons}
                data={props.data}
                request={props.request}
                onOpenCourse={() => go('course')}
                onOpenPacing={cyclingRace ? () => go('pacing') : undefined}
                onOpenNutrition={() => go('nutrition')}
                onOpenCard={() => go('race-card')}
              />
            )
          ) : tab === 'review' ? (
            <RaceReviewTab
              record={record}
              onRecordChange={setRecord}
              race={value.race}
              course={value.course}
              sections={value.sections}
              estimate={effectiveAnalysis.estimate}
              revision={value.revision}
              data={props.data}
              request={props.request}
              refresh={props.refresh}
              reloadAnalysis={reloadAll}
              onOpenTab={go}
            />
          ) : null}
          <div hidden={tab !== 'preparation'}>
            <Preparation
              onEditorChange={onPreparationChange}
              onReferenceChanged={keepDraftAfterReferenceChange}
              targetInput={targetInput}
              canStartReview={reviewIsOpen && !hasReview}
              race={value.race}
              course={value.course}
              data={props.data}
              request={props.request}
              reload={reloadAll}
              undoing={undoing}
              visible={tab === 'preparation'}
              roadRace={roadRace}
            />
            {!roadRace && (
              <PreparationSections
                onReviewDraft={preparationDirty ? reviewDraft : undefined}
                analysis={effectiveAnalysis}
                estimateWithEffortAndWeather={estimateWithEffortAndWeather}
                data={props.data}
                request={props.request}
                reload={reloadAll}
                openSection={preparationSection}
                onToggle={(section, open) =>
                  setPreparationSection((current) =>
                    open ? section : current === section ? null : current,
                  )
                }
                onOpen={go}
              />
            )}
          </div>
        </TabsContent>
      </Tabs>
    </>
  );
}
function useRaceEditor(pinRace: () => void) {
  const [state, setState] = useState({ dirty: false, busy: false });
  const onChange = useCallback<EditorChange>(
    (dirty, busy) => {
      if (dirty || busy) pinRace();
      setState({ dirty, busy });
    },
    [pinRace],
  );
  return { ...state, onChange };
}

export default function RacePage(props: PluginPageProps) {
  const [history] = useAddressValue('history', '');
  const races = props.data.events
    .filter((event) => event.kind === 'race')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const [comparison] = useAddressValue('compare', '');
  const [seed] = useAddressValue('choose', '');
  if (comparison || seed) return <ComparisonView seed={seed} />;
  if (history === '1')
    return <HistoryPage today={todayInTimeZone(props.data.profile?.timezone)} races={races} />;
  return <RaceDetails {...props} races={races} />;
}
// Follow the athlete's calendar even with a race left open overnight.
function useRaceToday(timezone?: string) {
  const [, tick] = useState(0);
  const today = todayInTimeZone(timezone);
  useEffect(() => {
    const update = () => {
      if (todayInTimeZone(timezone) !== today) tick((n) => n + 1);
    };
    const timer = window.setInterval(update, 15000);
    window.addEventListener('focus', update);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, [today, timezone]);
  return today;
}

function RaceDetails({
  races,
  ...props
}: PluginPageProps & { races: PluginPageProps['data']['events'] }) {
  const { navigate } = useWorkspace();
  const [returning] = useAddressValue('fromHistory', '');
  const today = useRaceToday(props.data.profile?.timezone);
  const [raceId, setRaceId] = useState(
    () =>
      (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('race')) ||
      races.find((race) => race.date >= today)?.id ||
      races.at(-1)?.id,
  );
  const selected =
    races.find((race) => race.id === raceId) ??
    races.find((race) => race.date >= today) ??
    races.at(-1);
  const [matching, setMatching] = useState(false);
  const [addingRace, setAddingRace] = useState(false);
  const confirm = useConfirm();
  const [savedEvent, setSavedEvent] = useState<{ title: string; date: string } | null>(null);
  // A refresh after creating a race can change the default before onSaved
  // asks whether to leave this race. Keep both editors on their record.
  const selectedId = selected?.id;
  const pinRace = useCallback(() => {
    if (selectedId) setRaceId(selectedId);
  }, [selectedId]);
  const preparation = useRaceEditor(pinRace);
  const course = useRaceEditor(pinRace);
  const pacing = useRaceEditor(pinRace);
  const addRace = () => {
    setSavedEvent(null);
    setAddingRace(true);
  };
  const undoing = useAction();
  const switchingDisabled = undoing.busy || preparation.busy || course.busy || pacing.busy;
  const chooseRace = async (chosenRaceId: string, season = false) => {
    if (switchingDisabled || chosenRaceId === selected?.id) return;
    const edits = unsavedEditsSentence([
      course.dirty && 'course changes',
      preparation.dirty && 'preparation',
      pacing.dirty && 'pacing entries',
    ]);
    if (
      edits &&
      !(await confirm(`Discard unsaved ${edits} for ${selected?.title}?`, 'Discard changes'))
    )
      return;
    undoing.setError(null);
    setSavedEvent(null);
    const stayOnAnalysis =
      new URLSearchParams(location.search).get('tab') === 'analysis' &&
      races.some((r) => r.id === chosenRaceId && r.date <= today);
    setRaceId(chosenRaceId);
    window.history.replaceState(
      window.history.state,
      '',
      `/races?race=${chosenRaceId}&tab=${season ? 'season' : stayOnAnalysis ? 'analysis' : 'overview'}`,
    );
  };
  const renderSelector = (dateLinks: React.ReactNode) =>
    selected && (
      <div className="race-selector">
        <div className="season-picker">
          <h1>{selected.title}</h1>
          <ChevronDown size={20} />
          <NativeSelect
            aria-label="Race"
            value={selected?.id ?? ''}
            disabled={switchingDisabled}
            onChange={(event) =>
              void chooseRace(
                event.target.value,
                new URLSearchParams(window.location.search).get('tab') === 'season',
              )
            }
          >
            {races.map((race) => (
              <option
                key={race.id}
                value={race.id}
                aria-label={
                  race.priority
                    ? `${race.title} · ${dateLabel(race.date, dateWithYear)} · ${racePriorityLabels[race.priority]}`
                    : undefined
                }
              >
                {race.title} · {dateLabel(race.date, dateWithYear)}
                {race.priority && ` · ${race.priority}`}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="season-meta">
          <span>
            <CalendarDays size={15} />
            {dateLabel(selected.date, { ...dateWithYear, weekday: 'short' })}
          </span>
          <span>{raceTypeLabels[selected.raceType ?? 'trail']}</span>
          {selected.priority && <span>{racePriorityLabels[selected.priority]}</span>}
          <strong>
            {selected.date < today ? 'Past race' : daysToRaceText(today, selected.date)}
          </strong>
          {dateLinks}
        </div>
      </div>
    );
  return (
    <div className="season-workspace race-workspace">
      <header className="season-tools">
        <strong>Races</strong>
        <div>
          <Button
            variant="ghost"
            disabled={switchingDisabled}
            onClick={() =>
              returning === '1' && window.history.length > 1
                ? window.history.back()
                : navigate('/races?history=1')
            }
          >
            {returning === '1' ? 'Back to race history' : 'Race history'}
          </Button>
          {selected && (
            <>
              {races.some((r) => r.date <= today) && (
                <Button
                  variant="outline"
                  disabled={switchingDisabled}
                  onClick={() => setMatching(true)}
                >
                  Find matching activities
                </Button>
              )}
              <Button variant="outline" disabled={switchingDisabled} onClick={addRace}>
                Add a race
              </Button>
            </>
          )}
        </div>
      </header>
      <div aria-live="polite">
        {savedEvent && (
          <p className="race-analysis race-notice">
            Saved {savedEvent.title} to Calendar.{' '}
            <a href={calendarAddressForDate(savedEvent.date)}>
              Open {dateLabel(savedEvent.date, dateWithYear)}
            </a>
          </p>
        )}
      </div>
      {selected ? (
        <SelectedRace
          today={today}
          onMatch={() => setMatching(true)}
          renderSelector={renderSelector}
          chooseRace={chooseRace}
          switchingDisabled={switchingDisabled}
          onPreparationChange={preparation.onChange}
          onCourseChange={course.onChange}
          onPacingChange={pacing.onChange}
          preparationDirty={preparation.dirty}
          key={selected.id}
          raceId={selected.id}
          undoing={undoing}
          {...props}
        />
      ) : (
        <>
          <PageHeader title="Races" description="Explore the course before race day." />
          <EmptyState
            icon={<Flag size={26} />}
            title="Add a race to your calendar"
            action={<Button onClick={addRace}>Add a race</Button>}
          >
            Give it a title and a date. It will appear here, ready for a GPX course.
          </EmptyState>
        </>
      )}
      {matching && selected && (
        <MatchDialog
          races={races.filter((r) => r.date <= today).reverse()}
          selected={
            selected.date <= today ? selected.id : races.filter((r) => r.date <= today).at(-1)!.id
          }
          onClose={() => setMatching(false)}
        />
      )}
      {addingRace && (
        <ContextEditor
          kind="event"
          defaultEventKind="race"
          onSaved={(values) => {
            if (values.kind !== 'race') {
              setSavedEvent({ title: String(values.title), date: String(values.date) });
              return;
            }
            void chooseRace(String(values.id));
          }}
          onClose={() => setAddingRace(false)}
        />
      )}
    </div>
  );
}
function RaceCourseLink({
  data,
  selection,
  request,
  refresh,
}: PluginPageProps & { selection?: ExtensionSelection }) {
  const race =
    selection?.kind === 'event' || selection?.kind === 'plan-race'
      ? data.events.find((event) => event.id === selection.id && event.kind === 'race')
      : undefined;
  if (race && selection?.kind === 'plan-race')
    return <PlanRace data={data} request={request} refresh={refresh} race={race} />;
  return race ? (
    <>
      {race.date <= todayInTimeZone(data.profile?.timezone) &&
        !data.raceReviews.some((review) => review.eventId === race.id && review.outcome) && (
          <Button asChild variant="outline">
            <a href={`/races?race=${race.id}&tab=review&record=1`}>Record result</a>
          </Button>
        )}
      <Button asChild variant="outline">
        <a href={`/races?race=${race.id}`}>
          {race.raceType === 'road' ? 'Open race preparation' : 'Open course analysis'}
        </a>
      </Button>
    </>
  ) : null;
}
export const contributions = {
  'race-course-link': RaceCourseLink,
  'next-race': NextRaceEntry,
};
