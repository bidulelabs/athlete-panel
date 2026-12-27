'use client';

import { describeConditions } from '@athlete-panel/contracts';
import { AccessExpiry, AccessSummary } from './access-summary';
import type { ReactNode } from 'react';
import { useWorkoutDateDraft, WorkoutDateFields } from './workout-coverage';
import { RecordingSelection } from './activity-access';
import type { ActivityComparisonGrant } from '@athlete-panel/contracts';
import { ImportAccess } from './import-access';
import { FileAccess } from './workout-files';
import type { LibraryFile } from '@athlete-panel/contracts';
import { useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  AGENT_GRANT_EXPIRY_HOURS,
  agentDateLabel,
  assistantAccess,
  assistantProfiles,
  describeActivityComparison,
  describeBenchmarks,
  historyProposalLabel,
  sportGroups,
  sportTypeLabel,
  type Activity,
  describeAgentAccess,
  describeRaceMatching,
  describeRaceHistory,
  effectiveAgentAccess,
  effectiveProfile,
  historicalScope,
  includesAgentDate,
  injuryActions,
  recommendedPermissions,
  pastRaceRange,
  intersectPastRaceRange,
  yearBeforeInclusive,
  type AssistantProfile,
  addCalendarYears,
  dateSchema,
  MAX_RACES_PER_CONNECTION,
  RACE_MATCH_BATCH_SIZE,
  racePriorityLabels,
  type RequestedWorkoutLog,
  type RaceHistoryGrant,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import {
  Badge,
  Button,
  Checkbox,
  dateLabel,
  ErrorMessage,
  Field,
  Input,
  NativeSelect,
} from '@athlete-panel/ui';
import { eventTitlesById, includePerformedDate } from './connection-periods';

const categories = {
  activities: 'Recorded activities',
  health: 'Health measurements',
  training: 'Plans, workouts and completion',
  context: 'Current profile, goals, events and injuries',
};
const expiryLabels: Record<number, string> = {
  1: '1 hour',
  4: '4 hours',
  24: '24 hours',
  [AGENT_GRANT_EXPIRY_HOURS.week]: '1 week',
  [AGENT_GRANT_EXPIRY_HOURS.month]: '30 days',
};
type Category = keyof typeof categories;
type Range = { from: string; to: string };

function WorkoutDates({
  range,
  onRange,
  day,
}: {
  range: Range;
  onRange: (range: Range) => void;
  day: string;
}) {
  const expanded =
    !range.from || !range.to || day < range.from || day > range.to
      ? includePerformedDate(range, day)
      : null;
  const latest = dateSchema.safeParse(range.from).success
    ? addCalendarYears(range.from, 1)
    : undefined;
  const endError =
    latest && range.to && (range.to < range.from || range.to > latest)
      ? `Choose an end date from ${range.from} through ${latest}, inclusive.`
      : null;
  return (
    <>
      <div className="form-grid">
        <Field label="Proposals from">
          <Input
            required
            type="date"
            value={range.from}
            onChange={(event) => onRange({ ...range, from: event.target.value })}
          />
        </Field>
        <Field label="Proposals through">
          <Input
            required
            type="date"
            min={latest ? range.from : undefined}
            max={latest}
            value={range.to}
            onChange={(event) => onRange({ ...range, to: event.target.value })}
          />
        </Field>
      </div>
      <ErrorMessage error={endError} />
      <p className="form-footnote">
        Both dates are included. Your assistant can read existing training and context on these
        dates.
      </p>
      {expanded && (
        <div role="status">
          <p>
            This period excludes the requested workout. Including it sets the proposal period to{' '}
            {agentDateLabel(expanded)}.
          </p>
          <Button type="button" variant="outline" onClick={() => onRange(expanded)}>
            Include {dateLabel(day)}
          </Button>
        </div>
      )}
    </>
  );
}

export function ConnectionAccess({
  recordings: activities,
  children,
  footer,
  timeZone,
  reviewedAt,
  today,
  weekStartsOn,
  errors,
  racesToPrepare,
  raceAnalysis,
  garminMatching,
  pastRaces = [],
  requestedLog,
  publicDemo = false,
}: {
  recordings: Activity[];
  timeZone: string;
  reviewedAt?: string;
  children: ReactNode;
  footer: ReactNode;
  publicDemo?: boolean;
  today: string;
  weekStartsOn: 0 | 1;
  errors: Record<string, string>;
  racesToPrepare: readonly TrainingEvent[];
  raceAnalysis: boolean;
  garminMatching: boolean;
  pastRaces?: readonly TrainingEvent[];
  requestedLog?: RequestedWorkoutLog;
}) {
  const summary = useRef<HTMLElement>(null);
  const [benchmarkSport, setBenchmarkSport] = useState('');
  const [benchmarkActivity, setBenchmarkActivity] = useState('');
  const [shareHistory, setShareHistory] = useState(!requestedLog);
  const [requestedOnly, setSpecial] = useState(!!requestedLog);
  const [singleDay, setSingleDay] = useState<string | null>(null);
  const special = requestedOnly || singleDay !== null;
  const [profile, setProfile] = useState<AssistantProfile>(requestedLog ? 'Plan' : 'Full coaching');
  const draft = useWorkoutDateDraft(today);
  const { invalidRange, limited, range } = draft;
  const [files, setFiles] = useState<LibraryFile[]>([]);
  const [rights, setRights] = useState(() =>
    recommendedPermissions(profile, publicDemo, raceAnalysis, garminMatching),
  );
  const injuryPeriod = (preset: AssistantProfile) =>
    preset === 'Full coaching' ? { from: yearBeforeInclusive(today), to: today } : undefined;
  const [injuries, setInjuries] = useState<Range | undefined>(() => injuryPeriod(profile));
  const planning = profile !== 'Analyse';
  const defaultRaces = (preset: AssistantProfile) =>
    preset === 'Full coaching'
      ? racesToPrepare.slice(0, MAX_RACES_PER_CONNECTION).map((race) => race.id)
      : [];
  const [customHistory, setHistoryRead] = useState<RaceHistoryGrant | null>();
  const [recordings, setRecordings] = useState<ActivityComparisonGrant['recordings']>('all');
  const [past, setPast] = useState<string[]>([]);
  const canMatch = raceAnalysis && !publicDemo;
  const [raceIds, setRaceIds] = useState(() => defaultRaces(profile));
  const chosenRaces = racesToPrepare.filter((race) => raceIds.includes(race.id));
  const [logRange, setLogRange] = useState(
    requestedLog ? { from: requestedLog.performedDate, to: requestedLog.performedDate } : null,
  );
  const [duration, setDuration] = useState<number>();
  const expiryHours = publicDemo
    ? 1
    : (duration ??
      (requestedLog || special ? AGENT_GRANT_EXPIRY_HOURS.week : AGENT_GRANT_EXPIRY_HOURS.month));
  const previewExpiry =
    reviewedAt && new Date(Date.parse(reviewedAt) + expiryHours * 3600000).toISOString();
  const [selected, setSelected] = useState<Category[]>(Object.keys(categories) as Category[]);
  const history = !special && (!planning || shareHistory);
  // Race preparation needs future dates. Keep the workout selection for when races are cleared.
  const workoutDates =
    singleDay !== null ? { from: singleDay, to: singleDay } : chosenRaces.length ? null : logRange;
  function choose(next: AssistantProfile) {
    setSpecial(false);
    setSingleDay(null);
    setProfile(next);
    draft.reset();
    setBenchmarkSport('');
    setBenchmarkActivity('');
    setPast([]);
    setRecordings('all');
    setHistoryRead(undefined);
    setRights(recommendedPermissions(next, publicDemo, raceAnalysis, garminMatching));
    setFiles([]);
    setSelected(Object.keys(categories) as Category[]);
    setRaceIds(defaultRaces(next));
    setInjuries(injuryPeriod(next));
    setShareHistory(!requestedOnly);
  }
  const fileAccess = !publicDemo && (
    <FileAccess
      files={rights.workoutFiles ? files : undefined}
      library={!special && rights.fileLibrary}
      onLibrary={
        special
          ? undefined
          : (fileLibrary) => {
              setFiles([]);
              setRights({
                ...rights,
                fileLibrary,
                manageFiles: profile === 'Full coaching' && rights.manageFiles,
              });
            }
      }
      manage={!special && rights.manageFiles}
      onManage={special ? undefined : (manageFiles) => setRights({ ...rights, manageFiles })}
      onChange={(selection) => {
        setFiles(selection ?? []);
        setRights({
          ...rights,
          workoutFiles: !!selection,
          fileLibrary: false,
          // A Plan opt-in ends when its last file is removed. Keep Full coaching opt-outs.
          manageFiles: rights.manageFiles && (profile === 'Full coaching' || !!selection?.length),
        });
      }}
    />
  );
  const scope = assistantAccess({
    benchmarkActivity,
    benchmarkSport,
    profile,
    rights: {
      ...rights,
      workoutFiles: singleDay === null && rights.workoutFiles,
      workoutDates: rights.workoutDates && !requestedLog,
      sportCorrections: rights.sportCorrections && !requestedLog,
      allPastRaces: canMatch && rights.allPastRaces,
    },
    workoutDates: limited ? range : undefined,
    recordings,
    pastRaceIds: canMatch ? past : [],
    raceHistory: canMatch ? customHistory : null,
    history: history ? { from: null, to: today } : null,
    planning: workoutDates ?? { from: today, to: null },
    categories: selected,
    weekStartsOn,
    today,
    injuries,
    sharedFiles: files.map(({ id, revision }) => ({ id, revision })),
    logOnly: special ? (requestedLog?.action ?? 'workout.complete') : undefined,
    races: { raceIds: chosenRaces.map((race) => race.id) },
  });
  const historyRead = scope.history?.raceHistory;
  const creationPeriod = historyRead && pastRaceRange(historyRead, today);
  // Keep the draft editable when an empty or reversed interval has no grant.
  const creationInput = customHistory?.managePastRaces ?? historyRead?.managePastRaces;
  function adjustHistory(range: Pick<RaceHistoryGrant, 'from' | 'to'>) {
    if (!historyRead) return;
    const { managePastRaces, ...read } = historyRead;
    setHistoryRead({
      ...read,
      ...range,
      raceIds: read.raceIds === 'all' ? 'all' : [],
      managePastRaces: intersectPastRaceRange(managePastRaces, range, today),
    });
  }
  const p = scope.planning,
    h = scope.history;
  const visibleHistory = historicalScope(effectiveAgentAccess(scope, today));
  const historyProposals = historyProposalLabel(visibleHistory);
  const proposalDates = p && (p.to === null ? 'Today and all future dates' : agentDateLabel(p));
  const effective = effectiveProfile(scope, publicDemo, raceAnalysis, garminMatching);
  const customized = effective === 'Customized';
  function option(key: keyof typeof rights, label: string, disabled = false) {
    return (
      <label className="checkbox-row" key={key}>
        <Checkbox
          name={key}
          disabled={disabled}
          checked={disabled ? false : rights[key]}
          onCheckedChange={(v) =>
            setRights({
              ...rights,
              [key]: v === true,
              ...(key === 'equipment' && !v ? { editEquipment: false } : {}),
            })
          }
        />
        {label}
      </label>
    );
  }
  const permissions = (
    <>
      {effective === 'Full coaching' && h && p ? (
        <>
          {!p.workoutDates && (
            <p>
              All available history through today
              <br />
              Proposals · {proposalDates}
            </p>
          )}
          <p>
            Shares training, recorded loads and reps, health, injuries, progress, feedback,
            preferences and your last 10 visible coaching decisions. Includes training locations,
            equipment and proposed updates. Can propose changes to your goals and heart rate
            settings. Compares performed sets and holds. Can propose corrections to reported weights
            and sets.
          </p>
          <p>
            You approve all changes, including saved decisions and injury changes for the past year.
            Each deletion requires confirmation.
          </p>
        </>
      ) : (
        <>
          {h && (
            <p>
              {!p?.workoutDates &&
                !!h.categories.length &&
                'All available history through today · '}
              {h.categories.join(', ') ||
                (h.raceHistory ? 'Race history only' : 'Choose a category')}
            </p>
          )}
          {p ? (
            <p>
              {!p.workoutDates && (
                <>
                  Proposals · {proposalDates} · Training, profile, health, activities, events and
                  injuries.{' '}
                </>
              )}
              {p.logOnly
                ? p.allowWorkoutLogs
                  ? 'Workout logging only.'
                  : 'Weight logging only.'
                : 'You approve every change.'}
            </p>
          ) : historyProposals ? (
            <p>Proposals · {historyProposals}. You approve every change.</p>
          ) : null}
          {h?.includePerformedExercises && (
            <p>
              Shares recorded strength loads and repetitions. Includes comparable sets, equipment
              and holds.
            </p>
          )}
          {p?.allowStrengthLogs && p.allowWorkoutLogs && (
            <p>Can propose corrections to reported weights and sets.</p>
          )}
          {p?.includeCoachingHistory && (
            <p>Shares your last 10 visible coaching decisions across programs.</p>
          )}
          {p?.allowCoachingDecision && (
            <p>Remembers new decisions only when you apply the proposal.</p>
          )}
          {p?.allowProfileChanges && <p>Can propose changes to goals and heart rate settings.</p>}
          {p?.includeEquipmentPreferences && (
            <p>
              Shares training locations, equipment and preferences
              {p.allowEquipmentPreferences ? ' and allows proposed changes' : ' for reading only'}.
            </p>
          )}
          {p?.includeCoachingPreferences && (
            <p>
              Shares coaching preferences
              {p.allowCoachingPreferences ? ' and allows proposed changes' : ''}.
            </p>
          )}
          {(p?.includeFollowUp || h?.includeFollowUp) && (
            <p>
              Shares injury progress and workout feedback within the approved periods and
              categories.
            </p>
          )}
          {p?.injuryManagement && (
            <p>
              Injuries · {agentDateLabel(p.injuryManagement)} ·{' '}
              {(Object.keys(injuryActions) as (keyof typeof injuryActions)[])
                .filter((key) => p.injuryManagement?.[key])
                .map((key) => injuryActions[key])
                .join(', ') || 'Read only'}
              . {p.injuryManagement.delete && 'Each deletion requires confirmation.'}
            </p>
          )}
        </>
      )}
      {p?.allowWorkoutActivityLinks && (
        <p>
          Can propose links to shared Garmin activities. You choose the recordings before applying.
        </p>
      )}
      {p?.workoutFiles && (
        <p>
          PDF and image proposals allowed.{' '}
          {p.workoutFiles.library
            ? 'Can search and download all active PDFs and images, including future additions and files outside the workout dates.'
            : p.workoutFiles.shared.length
              ? `${p.workoutFiles.shared.length} library ${p.workoutFiles.shared.length === 1 ? 'file' : 'files'} shared for linking.`
              : 'No library files shared.'}
          {p.workoutFiles.manage &&
            (p.workoutFiles.library
              ? ' Can propose replacements and removals. You approve changes and confirm each permanent deletion separately.'
              : ' Can propose replacement, detaching and deletion of unused selected files.')}
        </p>
      )}
      {h?.conditions && <p>{describeConditions(h.conditions)}</p>}
      {h?.activityComparisons && (
        <p>{describeActivityComparison(h.activityComparisons, activities)}</p>
      )}
      {p?.allowWorkoutSportCorrections && (
        <p>
          Can propose sport and subgroup corrections for completed and partial workouts. Recordings
          stay linked and unchanged.
        </p>
      )}
      {p?.objectives && (
        <p>
          Phase objectives ·{' '}
          {p.objectives.propose ? 'Read and propose creating, revising and retiring' : 'Read only'}{' '}
          within planning dates. Supporting evidence follows shared history.
          {p.objectives.outcomes &&
            ' Read phase objectives and outcomes in shared training history.'}
        </p>
      )}
      {h?.benchmarks && <p>{describeBenchmarks(h.benchmarks, activities)}</p>}
      <ImportAccess history={h} />
      {scope.raceProposalStatus && (
        <p>Race proposal status and review links shared for this connection only.</p>
      )}
      {visibleHistory?.raceHistory && (
        <p>
          {describeRaceHistory(
            visibleHistory.raceHistory,
            visibleHistory.categories,
            eventTitlesById(pastRaces),
          )}
        </p>
      )}
      {h?.raceMatching && <p>{describeRaceMatching(h.raceMatching, eventTitlesById(pastRaces))}</p>}
    </>
  );
  const options = (
    <div className="approval-options">
      {requestedLog && (
        <p>
          Your assistant wants to{' '}
          {requestedLog.action === 'workout.logStrengthLoads' ? 'log weights for' : 'log'} the
          workout performed on{' '}
          <strong>
            {dateLabel(requestedLog.performedDate, {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
          </strong>
          .
        </p>
      )}

      <input name="scope" type="hidden" value={JSON.stringify(scope)} />
      {requestedOnly ? (
        <Button variant="outline" type="button" onClick={() => choose('Plan')}>
          Choose broader access
        </Button>
      ) : (
        <fieldset className="access-profiles">
          <legend>What would you like your assistant to do?</legend>
          {(Object.keys(assistantProfiles) as AssistantProfile[]).map((name) => (
            <label key={name}>
              <input
                type="radio"
                name="profile"
                value={name}
                checked={!special && profile === name}
                onChange={() => choose(name)}
              />
              <span>
                <strong>{name}</strong>
                {!special && customized && name === profile && <> · Customized</>}
                <small>{assistantProfiles[name]}</small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {!requestedLog && (
        <label className="checkbox-row">
          <Checkbox
            checked={singleDay !== null}
            onCheckedChange={(value) => setSingleDay(value === true ? today : null)}
          />
          Log a single workout
        </label>
      )}
      {singleDay !== null && (
        <Field
          label="Workout date"
          hint="Shares training and context on this date for workout and weight logs only."
        >
          <Input
            required
            type="date"
            value={singleDay}
            onChange={(event) => setSingleDay(event.target.value)}
          />
        </Field>
      )}
      {publicDemo ? (
        <input type="hidden" name="expiresInHours" value={expiryHours} />
      ) : (
        <Field label="Access duration">
          <NativeSelect
            name="expiresInHours"
            value={expiryHours}
            onChange={(event) => setDuration(Number(event.target.value))}
          >
            {Object.entries(expiryLabels).map(([hours, label]) => (
              <option key={hours} value={hours}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}

      {requestedOnly && p?.logOnly === 'workout.complete' && fileAccess}
      {requestedLog && workoutDates && planning && (
        <details className="connection-customize">
          <summary>
            <ChevronRight size={16} aria-hidden="true" />
            Adjust workout dates
          </summary>
          <div className="connection-scope">
            <WorkoutDates
              range={workoutDates}
              day={requestedLog.performedDate}
              onRange={setLogRange}
            />
          </div>
        </details>
      )}
      {p?.workoutDates && (
        <details className="connection-customize">
          <summary>
            <ChevronRight size={16} aria-hidden="true" />
            Workout dates · {limited ? 'Limited range' : 'All dates'}
          </summary>
          <WorkoutDateFields draft={draft} />
        </details>
      )}
      {!special && planning && racesToPrepare.length > 0 && (
        <details className="connection-customize">
          <summary>
            <ChevronRight size={16} />
            Prepare a race
          </summary>
          {racesToPrepare.length > 0 && (
            <fieldset className="connection-races">
              <legend>Races to prepare</legend>
              <p className="form-footnote">
                Shares the plan, fueling rehearsals and course summary of each race you choose, up
                to {MAX_RACES_PER_CONNECTION}, and allows race plan proposals for them.
              </p>
              {racesToPrepare.map((race) => {
                const chosen = raceIds.includes(race.id);
                return (
                  <label className="checkbox-row" key={race.id}>
                    <Checkbox
                      name="raceIds"
                      value={race.id}
                      checked={chosen}
                      disabled={!chosen && raceIds.length >= MAX_RACES_PER_CONNECTION}
                      onCheckedChange={(value) => {
                        const next =
                          value === true
                            ? [...raceIds, race.id]
                            : raceIds.filter((id) => id !== race.id);
                        setRaceIds(next);
                        if (!next.length && profile === 'Plan')
                          setRights({
                            ...rights,
                            includeRaceLessons: false,
                            allowNutritionChanges: false,
                            allowRaceScenarios: false,
                          });
                      }}
                    />
                    <span>
                      {race.title} · {dateLabel(race.date)}
                      {race.priority && (
                        <>
                          {' '}
                          <Badge variant="outline" title={racePriorityLabels[race.priority]}>
                            <span aria-hidden="true">{race.priority}</span>
                            <span className="sr-only">{racePriorityLabels[race.priority]}</span>
                          </Badge>
                        </>
                      )}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {chosenRaces.length > 0 && (
            <details>
              <summary>Advanced race options</summary>{' '}
              {option('includeRaceLessons', 'Lessons from past race reviews')}
              {option(
                'allowNutritionChanges',
                'Allow proposals to add or change nutrition settings: products, carry capacity, preferences and hourly amounts',
              )}
              {option(
                'allowRaceScenarios',
                'Share race scenarios (the effort, weather and weather note of the race plan, and your saved scenarios) and let the assistant propose new ones',
              )}
            </details>
          )}
        </details>
      )}
      {!special && (
        <details className="connection-customize">
          <summary>
            <ChevronRight size={16} aria-hidden="true" />
            Customize permissions
          </summary>
          <details>
            <summary>Shared data</summary>
            {!publicDemo &&
              raceAnalysis &&
              (h?.raceMatching?.propose ||
                h?.raceHistory?.raceFeedback?.propose ||
                h?.raceHistory?.raceResults?.propose ||
                h?.raceHistory?.managePastRaces ||
                !!p?.raceIds?.length) &&
              option(
                'raceProposalStatus',
                'Share race proposal status and review links for this connection only',
              )}
            {history &&
              !publicDemo &&
              selected.includes('training') &&
              (selected.includes('activities') || rights.performed) && (
                <fieldset>
                  <legend>Benchmarks</legend>
                  {option('benchmarks', 'Read benchmark definitions')}
                  {rights.benchmarks && (
                    <>
                      {option('benchmarkResults', 'Compare eligible attempts and exclusions')}
                      {option('benchmarkDefine', 'Propose new or revised protocols')}
                      {option(
                        'benchmarkLink',
                        'Propose attaching or detaching attempts',
                        !rights.benchmarkResults,
                      )}
                      {planning && option('benchmarkSchedule', 'Propose repeat dates')}
                      <Field label="Benchmark sport">
                        <NativeSelect
                          value={benchmarkSport}
                          onChange={(e) => setBenchmarkSport(e.target.value)}
                        >
                          <option value="">All shared sports</option>
                          {sportGroups.map((s) => (
                            <option key={s.typeKey} value={s.typeKey}>
                              {sportTypeLabel(s.typeKey)}
                            </option>
                          ))}
                        </NativeSelect>
                      </Field>
                      {selected.includes('activities') && (
                        <Field
                          label="Benchmark recordings"
                          hint="Choose one recording from the current calendar period or share all recordings within history."
                        >
                          <NativeSelect
                            value={benchmarkActivity}
                            onChange={(e) => setBenchmarkActivity(e.target.value)}
                          >
                            <option value="">All shared recordings</option>
                            {activities
                              .filter((a) => a.localDate <= today)
                              .map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.localDate} · {a.title}
                                </option>
                              ))}
                          </NativeSelect>
                        </Field>
                      )}
                    </>
                  )}
                </fieldset>
              )}
            {history && canMatch && (
              <fieldset>
                <legend>Race history</legend>
                <label className="checkbox-row">
                  <Checkbox
                    checked={!!historyRead}
                    onCheckedChange={(v) =>
                      setHistoryRead(
                        v === true
                          ? {
                              read: true,
                              from: today.slice(0, 4) + '-01-01',
                              to: today,
                              raceIds: 'all',
                            }
                          : null,
                      )
                    }
                  />
                  Read race history
                </label>
                {historyRead && (
                  <>
                    <p>
                      Share races, status and missing records in these dates. Watch measurements
                      require Recorded activities. Manual workouts also require training history.
                    </p>
                    <label>
                      First race date
                      <Input
                        type="date"
                        required
                        max={today}
                        value={historyRead.from}
                        onChange={(e) =>
                          adjustHistory({ from: e.target.value, to: historyRead.to })
                        }
                      />
                    </label>
                    <label>
                      Last race date
                      <Input
                        type="date"
                        required
                        min={historyRead.from}
                        max={today}
                        value={historyRead.to}
                        onChange={(e) =>
                          adjustHistory({ to: e.target.value, from: historyRead.from })
                        }
                      />
                    </label>
                    <label className="checkbox-row">
                      <Checkbox
                        checked={historyRead.raceIds === 'all'}
                        onCheckedChange={(v) =>
                          setHistoryRead({
                            ...historyRead,
                            managePastRaces: undefined,
                            raceIds: v === true ? 'all' : [],
                          })
                        }
                      />
                      All races in these dates, including later additions
                    </label>
                    {historyRead.raceIds === 'all' && creationPeriod ? (
                      <>
                        <label className="checkbox-row">
                          <Checkbox
                            name="managePastRaces"
                            checked={!!creationInput}
                            onCheckedChange={(v) =>
                              setHistoryRead({
                                ...historyRead,
                                managePastRaces: v === true ? creationPeriod : undefined,
                              })
                            }
                          />
                          Manage past races
                        </label>
                        <p>
                          Propose missing race entries only. Each needs your approval. No workouts,
                          links, downloads or results.
                        </p>
                        {creationInput && (
                          <>
                            {!historyRead.managePastRaces && (
                              <ErrorMessage error="Choose both dates, with the first on or before the last, inside the shared past dates." />
                            )}
                            <label>
                              First date for new past races
                              <Input
                                type="date"
                                min={creationPeriod.from}
                                max={creationInput.to}
                                required
                                value={creationInput.from}
                                onChange={(e) =>
                                  setHistoryRead({
                                    ...historyRead,
                                    managePastRaces: {
                                      ...creationInput,
                                      from: e.target.value,
                                    },
                                  })
                                }
                              />
                            </label>
                            <label>
                              Last date for new past races
                              <Input
                                type="date"
                                min={creationInput.from}
                                max={creationPeriod.to}
                                required
                                value={creationInput.to}
                                onChange={(e) =>
                                  setHistoryRead({
                                    ...historyRead,
                                    managePastRaces: {
                                      ...creationInput,
                                      to: e.target.value,
                                    },
                                  })
                                }
                              />
                            </label>
                          </>
                        )}
                      </>
                    ) : (
                      <p>
                        Manage past races requires all races in a date range with at least one day
                        before today. Selected IDs cannot authorize creation.
                      </p>
                    )}
                    {historyRead.raceIds !== 'all' && (
                      <>
                        <p>Choose up to 100 races.</p>
                        {pastRaces
                          .filter((r) => r.date >= historyRead.from && r.date <= historyRead.to)
                          .map((r) => {
                            const ids = historyRead.raceIds === 'all' ? [] : historyRead.raceIds;
                            return (
                              <label className="checkbox-row" key={r.id}>
                                <Checkbox
                                  checked={ids.includes(r.id)}
                                  disabled={ids.length >= 100 && !ids.includes(r.id)}
                                  onCheckedChange={(v) =>
                                    setHistoryRead({
                                      ...historyRead,
                                      raceIds:
                                        v === true
                                          ? [...ids, r.id]
                                          : ids.filter((id) => id !== r.id),
                                    })
                                  }
                                />
                                {r.title} · {r.date}
                              </label>
                            );
                          })}
                      </>
                    )}
                    {selected.includes('activities') && (
                      <>
                        <label className="checkbox-row">
                          <Checkbox
                            checked={!!historyRead.raceAnalysis}
                            onCheckedChange={(v) =>
                              setHistoryRead({
                                ...historyRead,
                                raceAnalysis: v === true ? { read: true } : undefined,
                                raceSensors: undefined,
                              })
                            }
                          />
                          Read recording coverage, timing, gaps and pauses
                        </label>
                        {historyRead.raceAnalysis && (
                          <>
                            {(['intervals', 'splits'] as const).map((field) => (
                              <label key={field} className="checkbox-row">
                                <Checkbox
                                  checked={!!historyRead.raceAnalysis?.[field]}
                                  onCheckedChange={(v) => {
                                    const analysis = {
                                      ...historyRead.raceAnalysis,
                                      read: true as const,
                                    };
                                    const sensors = historyRead.raceSensors && {
                                      ...historyRead.raceSensors,
                                    };
                                    if (v === true) analysis[field] = true;
                                    else {
                                      delete analysis[field];
                                      if (sensors) delete sensors[field];
                                    }
                                    setHistoryRead({
                                      ...historyRead,
                                      raceAnalysis: analysis,
                                      raceSensors: sensors,
                                    });
                                  }}
                                />
                                {field === 'intervals'
                                  ? 'Compare recording intervals by time and distance'
                                  : 'Read recorded splits, terrain and pacing comparisons'}
                              </label>
                            ))}
                            <label className="checkbox-row">
                              <Checkbox
                                checked={!!historyRead.raceSensors}
                                onCheckedChange={(v) =>
                                  setHistoryRead({
                                    ...historyRead,
                                    raceSensors: v === true ? { read: true } : undefined,
                                  })
                                }
                              />
                              Include heart rate and cadence coverage
                            </label>

                            {(['intervals', 'splits'] as const).map(
                              (field) =>
                                historyRead.raceSensors &&
                                historyRead.raceAnalysis?.[field] && (
                                  <label key={field} className="checkbox-row">
                                    <Checkbox
                                      checked={!!historyRead.raceSensors[field]}
                                      onCheckedChange={(v) => {
                                        const sensors = {
                                          ...historyRead.raceSensors,
                                          read: true as const,
                                        };
                                        if (v === true) sensors[field] = true;
                                        else delete sensors[field];
                                        setHistoryRead({ ...historyRead, raceSensors: sensors });
                                      }}
                                    />
                                    {field === 'intervals'
                                      ? 'Share interval heart rate and cadence averages'
                                      : 'Share split heart rate and cadence averages'}
                                  </label>
                                ),
                            )}
                          </>
                        )}
                      </>
                    )}
                    <label className="checkbox-row">
                      <Checkbox
                        checked={!!historyRead.raceIntake}
                        onCheckedChange={(v) =>
                          setHistoryRead({
                            ...historyRead,
                            raceIntake: v === true ? { read: true } : undefined,
                          })
                        }
                      />
                      Read planned and reported race intake
                    </label>
                    <label className="checkbox-row">
                      <Checkbox
                        checked={!!historyRead.raceFeedback}
                        onCheckedChange={(v) =>
                          setHistoryRead({
                            ...historyRead,
                            raceFeedback: v === true ? { read: true } : undefined,
                          })
                        }
                      />
                      Read race feedback and reported limitations
                    </label>
                    {historyRead.raceFeedback && (
                      <>
                        <p>
                          Shares effort, satisfaction and reported limitations.
                          {h?.includeNotes
                            ? ' Private feedback notes are included with history notes.'
                            : ' Private feedback notes are excluded.'}
                        </p>
                        <label className="checkbox-row">
                          <Checkbox
                            checked={!!historyRead.raceFeedback.propose}
                            onCheckedChange={(v) =>
                              setHistoryRead({
                                ...historyRead,
                                raceFeedback:
                                  v === true ? { read: true, propose: true } : { read: true },
                              })
                            }
                          />
                          Propose race feedback for my approval
                        </label>
                      </>
                    )}
                    <label className="checkbox-row">
                      <Checkbox
                        checked={!!historyRead.raceResults}
                        onCheckedChange={(v) =>
                          setHistoryRead({
                            ...historyRead,
                            raceResults: v === true ? { read: true } : undefined,
                            raceLessons: undefined,
                          })
                        }
                      />
                      Read result metrics and confirmed editions
                    </label>
                    {historyRead.raceResults && (
                      <label className="checkbox-row">
                        <Checkbox
                          checked={!!historyRead.raceResults.structured}
                          onCheckedChange={(v) =>
                            setHistoryRead({
                              ...historyRead,
                              raceResults:
                                v === true ? { read: true, structured: true } : { read: true },
                              raceLessons: undefined,
                            })
                          }
                        />
                        Share official results, placings, results links and plan comparisons
                      </label>
                    )}
                    {historyRead.raceResults?.structured && (
                      <label className="checkbox-row">
                        <Checkbox
                          checked={!!historyRead.raceResults.published}
                          onCheckedChange={(v) =>
                            setHistoryRead({
                              ...historyRead,
                              raceResults: {
                                ...historyRead.raceResults!,
                                published: v === true ? true : undefined,
                              },
                            })
                          }
                        />
                        Share published classifications, statistics, source links and selected
                        competitor references
                      </label>
                    )}
                    {historyRead.raceResults?.structured && (
                      <label className="checkbox-row">
                        <Checkbox
                          checked={!!historyRead.raceResults.propose}
                          onCheckedChange={(v) =>
                            setHistoryRead({
                              ...historyRead,
                              raceResults: {
                                read: true,
                                structured: true,
                                published: historyRead.raceResults?.published,
                                propose: v === true ? true : undefined,
                              },
                              raceLessons: undefined,
                            })
                          }
                        />
                        Allow result proposals for these races
                      </label>
                    )}
                    {historyRead.raceResults?.propose && (
                      <>
                        <label className="checkbox-row">
                          <Checkbox
                            checked={!!historyRead.raceLessons?.propose}
                            onCheckedChange={(v) =>
                              setHistoryRead({
                                ...historyRead,
                                raceLessons: v === true ? { propose: true } : undefined,
                              })
                            }
                          />
                          Allow suggested lessons
                        </label>
                        <p>
                          You confirm each result before applying. Race feedback and past lessons
                          have separate permissions.
                        </p>
                      </>
                    )}
                  </>
                )}
              </fieldset>
            )}
            {history && selected.includes('activities') && canMatch && (
              <fieldset>
                <legend>Match past races</legend>
                <p>
                  Share matching evidence for all past races or choose up to {RACE_MATCH_BATCH_SIZE}{' '}
                  below. Each matching window covers up to {RACE_MATCH_BATCH_SIZE} races. Manual
                  activities require training history. GPS coordinates and source files stay
                  private.
                </p>
                <label className="checkbox-row">
                  <Checkbox
                    checked={rights.allPastRaces}
                    onCheckedChange={(value) => {
                      setPast([]);
                      setRights({
                        ...rights,
                        allPastRaces: value === true,
                        raceLinks: false,
                        recordedRoutes: false,
                      });
                    }}
                  />
                  All past races in shared history, including races added later within those dates
                </label>
                {!rights.allPastRaces &&
                  pastRaces.map((r) => (
                    <label key={r.id} className="checkbox-row">
                      <Checkbox
                        checked={past.includes(r.id)}
                        disabled={!past.includes(r.id) && past.length >= RACE_MATCH_BATCH_SIZE}
                        onCheckedChange={(v) =>
                          setPast((old) =>
                            v === true ? [...old, r.id] : old.filter((id) => id !== r.id),
                          )
                        }
                      />
                      {r.title} · {r.date}
                    </label>
                  ))}
                {h?.raceMatching && (
                  <>
                    <label className="checkbox-row">
                      <Checkbox
                        checked={rights.raceLinks}
                        onCheckedChange={(v) => {
                          setRights({ ...rights, raceLinks: v === true, recordedRoutes: false });
                        }}
                      />
                      Allow link, relink and unlink proposals for these races
                    </label>
                    {rights.raceLinks && (
                      <label className="checkbox-row">
                        <Checkbox
                          checked={rights.recordedRoutes}
                          onCheckedChange={(v) =>
                            setRights({ ...rights, recordedRoutes: v === true })
                          }
                        />
                        Allow recorded route imports. Applying a proposal may request the track from
                        Garmin or copy it from Apple Health.
                      </label>
                    )}
                  </>
                )}
              </fieldset>
            )}
            {planning && (
              <label className="checkbox-row">
                <Checkbox
                  checked={shareHistory}
                  onCheckedChange={(v) => setShareHistory(v === true)}
                />
                Share training history
              </label>
            )}
            {history ? (
              <fieldset>
                <legend>History data</legend>
                {!publicDemo &&
                  (selected.includes('activities') ||
                    selected.includes('training') ||
                    h?.raceHistory?.read) && (
                    <>
                      {option('conditions', 'Read effort conditions')}
                      {rights.conditions &&
                        option(
                          'proposeConditions',
                          'Propose athlete condition reports and corrections',
                        )}
                    </>
                  )}
                {!publicDemo && selected.includes('activities') && (
                  <>
                    {option('activityComparisons', 'Compare recorded activities')}
                    {h?.activityComparisons && (
                      <details>
                        <summary>Recordings and sensor averages</summary>
                        {option('comparePower', 'Compare power')}
                        {option('compareHeartRate', 'Compare heart rate')}
                        {option('compareCadence', 'Compare cadence')}
                        <RecordingSelection
                          key={(h.from ?? 'all') + '-' + h.to}
                          from={h.from}
                          to={h.to}
                          value={recordings}
                          sensors={h.activityComparisons.sensors}
                          onChange={setRecordings}
                        />
                      </details>
                    )}
                  </>
                )}
                {selected.includes('training') &&
                  option('performed', 'Share recorded strength loads and repetitions')}
                {(Object.keys(categories) as Category[]).map((category) => (
                  <label className="checkbox-row" key={category}>
                    <Checkbox
                      name="categories"
                      value={category}
                      checked={selected.includes(category)}
                      onCheckedChange={(value) =>
                        setSelected((items) =>
                          value === true
                            ? [...items, category]
                            : items.filter((item) => item !== category),
                        )
                      }
                    />
                    {categories[category]}
                  </label>
                ))}
              </fieldset>
            ) : (
              <p>No history selected.</p>
            )}
            {planning && (
              <p>
                {p?.workoutDates
                  ? 'Planning shares workout dates separately from events and injuries. Only selected activity and health history is included.'
                  : 'Planning also shares training, profile, events, injuries, activities and health from the first proposal date.'}
              </p>
            )}
          </details>
          {planning && (
            <details>
              <summary>Training and workout permissions</summary>
              {option('events', 'Allow proposals to create and change races and goals')}
              {option('editProfile', 'Allow proposals to change goals and heart rate settings')}
              {option('phases', 'Allow proposals to change plan phases')}
              {!publicDemo && (
                <>
                  {option('objectives', 'Read phase objectives within planning dates')}
                  {rights.objectives &&
                    history &&
                    selected.includes('training') &&
                    option(
                      'outcomes',
                      'Read phase objectives and outcomes in shared training history',
                    )}
                  {rights.objectives &&
                    option(
                      'proposeObjectives',
                      'Propose creating, revising and retiring objectives',
                    )}
                </>
              )}
              {!publicDemo &&
                !requestedLog &&
                history &&
                selected.includes('training') &&
                option('sportCorrections', 'Propose sport corrections for recorded workouts')}
              {garminMatching &&
                p?.workoutDates &&
                selected.includes('activities') &&
                !publicDemo &&
                option('workoutActivityLinks', 'Propose links to imported Garmin activities')}
              {option('logs', 'Log workouts, including weights, sets and reps')}
              {option(
                'loads',
                rights.logs
                  ? 'Correct reported weights and sets'
                  : 'Log weights on recorded workouts',
              )}
              {fileAccess}
            </details>
          )}
          {planning && (
            <details>
              <summary>Injury management</summary>
              {option('followUp', 'Share injury progress and workout feedback')}
              {rights.followUp && (
                <>
                  {rights.logs ? (
                    option('feedback', 'Propose workout feedback')
                  ) : (
                    <p>Enable workout logging to propose feedback.</p>
                  )}
                  <label className="checkbox-row">
                    <Checkbox
                      checked={!!injuries}
                      onCheckedChange={(v) =>
                        setInjuries(
                          v ? (injuryPeriod(profile) ?? { from: today, to: today }) : undefined,
                        )
                      }
                    />
                    Use a separate injury period
                  </label>
                  {injuries && (
                    <div className="form-grid">
                      {(['from', 'to'] as const).map((key) => (
                        <Field key={key} label={key === 'from' ? 'Manage from' : 'Manage through'}>
                          <Input
                            required
                            type="date"
                            value={injuries[key]}
                            max={today}
                            onChange={(e) => setInjuries({ ...injuries, [key]: e.target.value })}
                          />
                        </Field>
                      ))}
                    </div>
                  )}
                  {p?.injuryManagement ? (
                    (Object.keys(injuryActions) as (keyof typeof injuryActions)[]).map((key) =>
                      option(key, injuryActions[key]),
                    )
                  ) : (
                    <p>Choose history or a separate period to propose injury changes.</p>
                  )}
                </>
              )}
            </details>
          )}
          {planning && (
            <details>
              <summary>Coaching preferences and memory</summary>
              {option('memory', 'Share the last 10 visible coaching decisions')}
              {option('remember', 'Remember new decisions after approval')}
              {option('equipment', 'Share training locations, equipment and preferences')}
              {rights.equipment &&
                option('editEquipment', 'Propose equipment and location updates')}
              {option('preferences', 'Share coaching preferences')}
              {rights.preferences && option('editPreferences', 'Propose preference updates')}
            </details>
          )}
          <details>
            <summary>Private notes</summary>
            {history && option('historyNotes', 'Include private notes in history')}
            {planning && option('planningNotes', 'Include private notes in planning')}
          </details>
          <Button type="button" variant="outline" onClick={() => choose(profile)}>
            Reset to recommended permissions
          </Button>
        </details>
      )}
      <ErrorMessage error={errors.capabilities ?? null} />
    </div>
  );
  return (
    <div className="connection-access">
      {options}
      <aside className="approval-decision">
        <section
          ref={summary}
          tabIndex={-1}
          className="connection-receipt"
          aria-label="Access summary"
          aria-live="polite"
        >
          <h2>Access summary</h2>
          <strong>
            {effective} · {expiryLabels[expiryHours]}
          </strong>
          <AccessSummary
            grant={scope}
            today={today}
            invalid={!!p?.workoutDates && invalidRange}
            publicDemo={publicDemo}
            expiry={
              previewExpiry ? (
                <AccessExpiry value={previewExpiry} timeZone={timeZone} />
              ) : (
                expiryLabels[expiryHours] + ' after approval'
              )
            }
          />
          {p?.raceIds && (
            <p className="selected-races">
              Race preparation · {chosenRaces.map((r) => r.title).join(', ')} · Course, fueling
              rehearsals, nutrition profile and race plan proposals.
            </p>
          )}
          <p>
            {p || historyProposals
              ? 'Only you can apply changes. Proposals expire after seven days.'
              : 'Read only. No proposals.'}
          </p>
          <details>
            <summary>Shared permissions</summary>
            {permissions}
            {!special &&
              profile === 'Full coaching' &&
              racesToPrepare.length > 0 &&
              !p?.raceIds && <p>Race preparation is off.</p>}
            {p?.raceIds && requestedLog && !includesAgentDate(p, requestedLog.performedDate) && (
              <p>
                Race preparation starts today and excludes the requested workout. Deselect all races
                to restore the workout dates.
              </p>
            )}
            {p?.raceIds && (
              <p>
                {p.includeRaceLessons && 'Past lessons shared. '}
                {p.allowNutritionChanges && 'Nutrition changes can be proposed. '}
                {p.allowRaceScenarios && 'Scenarios shared and proposals allowed.'}
              </p>
            )}
          </details>
          <details>
            <summary>Access details</summary>
            {describeAgentAccess(
              scope,
              eventTitlesById([...racesToPrepare, ...pastRaces]),
              today,
            ).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </details>
        </section>
        <p className="form-footnote">
          Your external agent may send shared data to its model provider. Secrets, raw provider
          payloads and GPS are always excluded.
        </p>
        {footer}
        <div className="dialog-actions approval-actions">
          <button
            type="button"
            className="review-access"
            onClick={() => {
              summary.current?.focus({ preventScroll: true });
              summary.current?.scrollIntoView({ block: 'start' });
            }}
          >
            <strong>
              {effective} · {expiryLabels[expiryHours]}
            </strong>
            <span>Review access</span>
          </button>
          {children}
        </div>
      </aside>
    </div>
  );
}
