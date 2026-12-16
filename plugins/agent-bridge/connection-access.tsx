'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  AGENT_GRANT_EXPIRY_HOURS,
  assistantAccess,
  assistantProfiles,
  describeAgentAccess,
  effectiveProfile,
  injuryActions,
  recommendedPermissions,
  type AssistantProfile,
  addCalendarYears,
  dateSchema,
  MAX_RACES_PER_CONNECTION,
  racePriorityLabels,
  type RequestedWorkoutLog,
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
import {
  eventTitlesById,
  historyPresetRange,
  includePerformedDate,
  planningPresetRange,
} from './connection-periods';

const defaultHistoryPreset = '1';
const defaultPlanningPreset = '12weeks';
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
  [AGENT_GRANT_EXPIRY_HOURS.month]: '1 month (30 days)',
};
type Category = keyof typeof categories;
type Range = { from: string; to: string };

function DateRange({
  kind,
  custom,
  range,
  onRange,
}: {
  kind: 'history' | 'planning';
  custom: boolean;
  range: Range;
  onRange: (range: Range) => void;
}) {
  const history = kind === 'history';
  const names = history ? ['historyFrom', 'historyTo'] : ['from', 'to'];
  if (!custom)
    return (
      <>
        <input type="hidden" name={names[0]} value={range.from} />
        <input type="hidden" name={names[1]} value={range.to} />
      </>
    );
  const latest =
    !history && dateSchema.safeParse(range.from).success
      ? addCalendarYears(range.from, 1)
      : undefined;
  const endError =
    latest && range.to && (range.to < range.from || range.to > latest)
      ? `Choose an end date from ${range.from} through ${latest}, inclusive.`
      : null;
  return (
    <>
      <div className="form-grid">
        <Field label={history ? 'History from' : 'Proposals from'}>
          <Input
            required
            type="date"
            name={names[0]}
            value={range.from}
            onChange={(event) => onRange({ ...range, from: event.target.value })}
          />
        </Field>
        <Field label={history ? 'History through' : 'Proposals through'}>
          <Input
            required
            type="date"
            name={names[1]}
            min={latest ? range.from : undefined}
            max={latest}
            value={range.to}
            onChange={(event) => onRange({ ...range, to: event.target.value })}
          />
        </Field>
      </div>
      <ErrorMessage error={endError} />
      <p className="form-footnote">
        Both dates are included. Up to {history ? 'five calendar years' : 'one calendar year'};
        future dates are allowed.
      </p>
    </>
  );
}

/** The receipt and submitted scopes use the same values; presets never couple the ranges. */
export function ConnectionAccess({
  today,
  weekStartsOn,
  errors,
  racesToPrepare,
  requestedLog,
  publicDemo = false,
}: {
  publicDemo?: boolean;
  today: string;
  weekStartsOn: 0 | 1;
  errors: Record<string, string>;
  racesToPrepare: readonly TrainingEvent[];
  requestedLog?: RequestedWorkoutLog;
}) {
  const [historyPreset, setHistoryPreset] = useState(defaultHistoryPreset);
  const [planningPreset, setPlanningPreset] = useState(
    requestedLog ? 'custom' : defaultPlanningPreset,
  );

  const [special, setSpecial] = useState(!!requestedLog);
  const [profile, setProfile] = useState<AssistantProfile>(requestedLog ? 'Plan' : 'Full coaching');
  const [rights, setRights] = useState(() => recommendedPermissions(profile));
  const [injuries, setInjuries] = useState<Range>();
  const planning = profile !== 'Analyse';
  const [raceIds, setRaceIds] = useState<string[]>([]);
  const [includeRaceLessons, setIncludeRaceLessons] = useState(false);
  const [allowNutritionChanges, setAllowNutritionChanges] = useState(false);
  const [allowRaceScenarios, setAllowRaceScenarios] = useState(false);
  const chosenRaces = racesToPrepare.filter((race) => raceIds.includes(race.id));
  const [historyRange, setHistoryRange] = useState(() =>
    historyPresetRange(today, defaultHistoryPreset),
  );
  const [planningRange, setPlanningRange] = useState(() =>
    requestedLog
      ? { from: requestedLog.performedDate, to: requestedLog.performedDate }
      : planningPresetRange(today, defaultPlanningPreset),
  );
  const [expiryHours, setExpiryHours] = useState(publicDemo ? 1 : AGENT_GRANT_EXPIRY_HOURS.week);
  const [selected, setSelected] = useState<Category[]>(Object.keys(categories) as Category[]);
  const history = !special && historyPreset !== 'none';
  function clearRaceOptions() {
    setAllowRaceScenarios(false);
    setAllowNutritionChanges(false);
    setIncludeRaceLessons(false);
  }
  function choose(next: AssistantProfile) {
    setSpecial(false);
    setProfile(next);
    setRights(recommendedPermissions(next));
    setSelected(Object.keys(categories) as Category[]);
    setRaceIds([]);
    clearRaceOptions();
    setInjuries(undefined);
    if (special) setHistoryPreset('none');
    if (!special && (raceIds.length || historyPreset === 'none')) {
      setHistoryPreset(defaultHistoryPreset);
      setHistoryRange(historyPresetRange(today, defaultHistoryPreset));
      setPlanningPreset(defaultPlanningPreset);
      setPlanningRange(planningPresetRange(today, defaultPlanningPreset));
    }
  }
  const scope = assistantAccess({
    profile,
    rights,
    history: history ? historyRange : null,
    planning: planningRange,
    categories: selected,
    weekStartsOn,
    today,
    injuries,
    logOnly: special ? requestedLog?.action : undefined,
    races: raceIds.length
      ? {
          raceIds: chosenRaces.map((r) => r.id),
          includeRehearsals: true,
          ...(includeRaceLessons ? { includeRaceLessons } : {}),
          ...(allowNutritionChanges ? { allowNutritionChanges } : {}),
          ...(allowRaceScenarios ? { allowRaceScenarios } : {}),
        }
      : undefined,
  });
  const p = scope.planning,
    h = scope.history;
  const effective = effectiveProfile(scope);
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
              ...(key === 'logs' && v ? { loads: true } : {}),
            })
          }
        />
        {label}
      </label>
    );
  }
  const day = requestedLog?.performedDate;
  const missesDay =
    day &&
    (!planningRange.from ||
      !planningRange.to ||
      day < planningRange.from ||
      day > planningRange.to);
  const expanded = missesDay ? includePerformedDate(planningRange, day) : null;
  const range = (value: Range) =>
    `${value.from || 'Choose a start date'} through ${value.to || 'choose an end date'}`;
  return (
    <div className="connection-access">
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
      {special ? (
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
                checked={profile === name}
                onChange={() => choose(name)}
              />
              <span>
                <strong>{name}</strong>
                {customized && name === profile && <> · Customized</>}
                <small>{assistantProfiles[name]}</small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {!special && (
        <div className="connection-scope">
          <Field label="Training history">
            <NativeSelect
              value={historyPreset}
              onChange={(event) => {
                const value = event.target.value;
                setHistoryPreset(value);
                if (value === '4weeks' || value === '1' || value === '5')
                  setHistoryRange(historyPresetRange(today, value));
              }}
            >
              <option value="4weeks">Last 4 weeks</option>
              <option value="1">Last year</option>
              <option value="5">Last 5 years</option>
              <option value="custom">Custom dates</option>
              <option value="none">None</option>
            </NativeSelect>
          </Field>
          {history && (
            <>
              <input type="hidden" name="allowHistory" value="on" />
              <DateRange
                kind="history"
                custom={historyPreset === 'custom'}
                range={historyRange}
                onRange={setHistoryRange}
              />
            </>
          )}
          <ErrorMessage error={errors.history ?? null} />
        </div>
      )}
      <div className="connection-scope">
        {planning && (
          <>
            <Field label="Planning period">
              <NativeSelect
                value={planningPreset}
                onChange={(event) => {
                  const value = event.target.value;
                  setPlanningPreset(value);
                  if (value === 'short' || value === '12weeks' || value === 'year')
                    setPlanningRange(planningPresetRange(today, value));
                }}
              >
                <option value="short">Next 2 weeks</option>
                <option value="12weeks">Next 12 weeks</option>
                <option value="year">Next year</option>
                <option value="custom">Custom dates</option>
              </NativeSelect>
            </Field>
            <DateRange
              kind="planning"
              custom={planningPreset === 'custom'}
              range={planningRange}
              onRange={setPlanningRange}
            />
            <p className="form-footnote">
              Your assistant can also read existing training and context in this period.
            </p>
            <ErrorMessage error={errors.planning ?? null} />
            {expanded && day && (
              <div role="status">
                <p>
                  This period excludes the requested workout. Including it sets the proposal period
                  to {range(expanded)}.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setPlanningPreset('custom');
                    setPlanningRange(expanded);
                  }}
                >
                  Include {dateLabel(day)}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {publicDemo ? (
        <input type="hidden" name="expiresInHours" value={expiryHours} />
      ) : (
        <Field label="Access duration">
          <NativeSelect
            name="expiresInHours"
            value={expiryHours}
            onChange={(event) => setExpiryHours(Number(event.target.value))}
          >
            {Object.entries(expiryLabels).map(([hours, label]) => (
              <option key={hours} value={hours}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </Field>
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
                        const lastRaceDate = racesToPrepare
                          .filter((item) => next.includes(item.id))
                          .map((item) => item.date)
                          .at(-1);
                        if (!lastRaceDate) {
                          clearRaceOptions();
                          setPlanningPreset(defaultPlanningPreset);
                          setPlanningRange(planningPresetRange(today, defaultPlanningPreset));
                          return;
                        }
                        setPlanningPreset('custom');
                        setPlanningRange({ from: today, to: lastRaceDate });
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
              {chosenRaces.length > 0 && (
                <label className="checkbox-row">
                  <Checkbox
                    name="includeRaceLessons"
                    checked={includeRaceLessons}
                    onCheckedChange={(value) => setIncludeRaceLessons(value === true)}
                  />
                  Lessons from past race reviews
                </label>
              )}
              {chosenRaces.length > 0 && (
                <label className="checkbox-row">
                  <Checkbox
                    name="allowNutritionChanges"
                    checked={allowNutritionChanges}
                    onCheckedChange={(value) => setAllowNutritionChanges(value === true)}
                  />
                  Allow proposals to add or change nutrition settings: products, carry capacity,
                  preferences and hourly amounts
                </label>
              )}
              {chosenRaces.length > 0 && (
                <label className="checkbox-row">
                  <Checkbox
                    name="allowRaceScenarios"
                    checked={allowRaceScenarios}
                    onCheckedChange={(value) => setAllowRaceScenarios(value === true)}
                  />
                  Share race scenarios (the effort, weather and weather note of the race plan, and
                  your saved scenarios) and let the assistant propose new ones
                </label>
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
            {history ? (
              <fieldset>
                <legend>History data</legend>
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
                The planning period shares training, profile, events, injuries, activities and
                health.
              </p>
            )}
          </details>
          {planning && (
            <details>
              <summary>Training and workout permissions</summary>
              {option('events', 'Allow proposals to create races and goals')}
              {option('phases', 'Allow proposals to change plan phases')}
              {option('logs', 'Log workouts, including weights, sets and reps')}
              {!rights.logs && option('loads', 'Log weights on recorded workouts')}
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
                        setInjuries(v ? { from: today, to: today } : undefined)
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
      <section className="connection-receipt" aria-label="Access summary" aria-live="polite">
        <strong>
          {effective} · {expiryLabels[expiryHours]} after approval
          {publicDemo && ', or sooner if you sign out or the demo resets.'}
        </strong>
        {effective === 'Full coaching' && h && p ? (
          <>
            <p>
              History · {range(h)}
              <br />
              Planning · {range(p)}
            </p>
            <p>
              Shares training, recorded loads and reps, health, injuries, progress, feedback,
              preferences and your last 10 visible coaching decisions. Includes training locations,
              equipment and proposed updates.
            </p>
            <p>
              You approve all changes, including saved decisions and injury deletion within the
              history period. Each deletion requires confirmation.
            </p>
          </>
        ) : (
          <>
            {h && (
              <p>
                History · {range(h)} · {h.categories.join(', ') || 'Choose a category'}
              </p>
            )}
            {p ? (
              <p>
                Planning · {range(p)} · Training, profile, health, activities, events and injuries.{' '}
                {p.logOnly
                  ? p.allowWorkoutLogs
                    ? 'Workout logging only.'
                    : 'Weight logging only.'
                  : 'You approve every change.'}
              </p>
            ) : (
              <p>Read only. No proposals.</p>
            )}
            {h?.includePerformedExercises && <p>Shares recorded strength loads and repetitions.</p>}
            {p?.includeCoachingHistory && (
              <p>Shares your last 10 visible coaching decisions across programs.</p>
            )}
            {p?.allowCoachingDecision && (
              <p>Remembers new decisions only when you apply the proposal.</p>
            )}
            {p?.includeEquipmentPreferences && (
              <p>
                Shares training locations, equipment and preferences
                {p.allowEquipmentPreferences ? ' and allows proposed changes' : ' for reading only'}
                .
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
                Shares injury progress and workout feedback within the selected periods and
                categories.
              </p>
            )}
            {p?.injuryManagement && (
              <p>
                Injuries · {range(p.injuryManagement)} ·{' '}
                {(Object.keys(injuryActions) as (keyof typeof injuryActions)[])
                  .filter((key) => p.injuryManagement?.[key])
                  .map((key) => injuryActions[key])
                  .join(', ') || 'Read only'}
                . {p.injuryManagement.delete && 'Each deletion requires confirmation.'}
              </p>
            )}
            {p?.raceIds && (
              <p>
                Race preparation · {chosenRaces.map((r) => r.title).join(', ')} · Course, fueling
                rehearsals, nutrition profile and race plan proposals.{' '}
                {includeRaceLessons && 'Past lessons shared. '}
                {allowNutritionChanges && 'Nutrition changes allowed. '}
                {allowRaceScenarios && 'Scenarios shared and proposals allowed.'}
              </p>
            )}
          </>
        )}
        <p>
          {!p?.includeNotes && !h?.includeNotes
            ? 'Private notes are excluded.'
            : `Private notes included in ${[h?.includeNotes && 'history', p?.includeNotes && 'planning'].filter(Boolean).join(' and ')}.`}
        </p>
        <details>
          <summary>Access details</summary>
          {describeAgentAccess(scope, eventTitlesById(racesToPrepare)).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </details>
      </section>
      <p className="form-footnote">
        Your external agent may send shared data to its model provider. Secrets, raw provider
        payloads and GPS are always excluded.
      </p>
    </div>
  );
}
