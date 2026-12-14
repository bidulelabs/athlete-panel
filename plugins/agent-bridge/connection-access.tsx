'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  AGENT_GRANT_EXPIRY_HOURS,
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
  const [planning, setPlanning] = useState(true);
  const [allowEventCreation, setAllowEventCreation] = useState(true);
  const [allowPhaseChanges, setAllowPhaseChanges] = useState(true);
  const [raceIds, setRaceIds] = useState<string[]>([]);
  const [includeRaceLessons, setIncludeRaceLessons] = useState(false);
  const [allowNutritionChanges, setAllowNutritionChanges] = useState(false);
  const [allowRaceScenarios, setAllowRaceScenarios] = useState(false);
  const chosenRaces = racesToPrepare.filter((race) => raceIds.includes(race.id));
  const chosenRaceTitles = new Intl.ListFormat('en').format(chosenRaces.map((race) => race.title));
  const [historyRange, setHistoryRange] = useState(() =>
    historyPresetRange(today, defaultHistoryPreset),
  );
  const [planningRange, setPlanningRange] = useState(() =>
    requestedLog
      ? { from: requestedLog.performedDate, to: requestedLog.performedDate }
      : planningPresetRange(today, defaultPlanningPreset),
  );
  const [historyNotes, setHistoryNotes] = useState(false);
  const [planningNotes, setPlanningNotes] = useState(false);
  const [expiryHours, setExpiryHours] = useState(publicDemo ? 1 : AGENT_GRANT_EXPIRY_HOURS.week);
  const [selected, setSelected] = useState<Category[]>(Object.keys(categories) as Category[]);
  const history = historyPreset !== 'none';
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
      <div className="connection-scope">
        <Field label="How much history can your assistant read?">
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
            <option value="1">Last 1 year</option>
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
      <div className="connection-scope">
        <Field label="Can it suggest training changes?">
          <NativeSelect
            value={planning ? 'yes' : 'no'}
            onChange={(event) => setPlanning(event.target.value === 'yes')}
          >
            <option value="yes">Yes, for me to review</option>
            <option value="no">No, analysis only</option>
          </NativeSelect>
        </Field>
        {planning && (
          <>
            <input type="hidden" name="allowPlanning" value="on" />
            <Field label="Proposal period">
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
            <label className="checkbox-row">
              <Checkbox
                name="allowEventCreation"
                checked={allowEventCreation}
                onCheckedChange={(value) => setAllowEventCreation(value === true)}
              />
              Allow proposals to create races and goals
            </label>
            <label className="checkbox-row">
              <Checkbox
                name="allowPhaseChanges"
                checked={allowPhaseChanges}
                onCheckedChange={(value) => setAllowPhaseChanges(value === true)}
              />
              Allow proposals to change plan phases
            </label>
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
                          if (!lastRaceDate) return;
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
          </>
        )}
      </div>
      <ErrorMessage error={errors.capabilities ?? null} />
      {(history || planning) && (
        <details className="connection-customize">
          <summary>
            <ChevronRight size={16} aria-hidden="true" />
            Customize shared data
          </summary>
          {history && (
            <fieldset>
              <legend>History data</legend>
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
              <label className="checkbox-row">
                <Checkbox
                  name="historyNotes"
                  checked={historyNotes}
                  onCheckedChange={(value) => setHistoryNotes(value === true)}
                />
                Include private notes in history
              </label>
            </fieldset>
          )}
          {planning && (
            <fieldset>
              <legend>Proposal context</legend>
              <p>
                Profile, goals, availability, zones, training, events, injuries, activities and
                health in the proposal period.
              </p>
              <label className="checkbox-row">
                <Checkbox
                  name="includeNotes"
                  checked={planningNotes}
                  onCheckedChange={(value) => setPlanningNotes(value === true)}
                />
                Include private notes in the proposal period
              </label>
            </fieldset>
          )}
        </details>
      )}
      {publicDemo ? (
        <input type="hidden" name="expiresInHours" value={expiryHours} />
      ) : (
        <Field label="Access expires after">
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
      <section className="connection-receipt" aria-label="Access summary" aria-live="polite">
        <h2>Before you approve</h2>
        <dl>
          <div>
            <dt>Read history</dt>
            <dd>
              {history ? (
                <>
                  {range(historyRange)}
                  <br />
                  {selected.length
                    ? selected.map((category) => categories[category]).join(' · ')
                    : 'Select at least one history category.'}
                  <br />
                  Private notes: {historyNotes ? 'included' : 'excluded'} · Weeks start{' '}
                  {weekStartsOn === 0 ? 'Sunday' : 'Monday'}
                </>
              ) : planning ? (
                'Only the proposal period, shown below.'
              ) : (
                'No history selected.'
              )}
            </dd>
          </div>
          <div>
            <dt>Propose changes</dt>
            <dd>
              {planning ? (
                <>
                  {range(planningRange)}
                  <br />
                  Create races and goals: {allowEventCreation ? 'permitted' : 'not permitted'}
                  <br />
                  Change plan phases: {allowPhaseChanges ? 'permitted' : 'not permitted'}
                  <br />
                  Log workouts performed in this period, including weights, sets and reps.
                  <br />
                  Race preparation:{' '}
                  {chosenRaces.length > 0
                    ? `${chosenRaceTitles}, with fueling rehearsals${includeRaceLessons ? ', your lessons from past race reviews (with the titles and dates of your other races)' : ''} and your nutrition profile (products, carry capacity, preferences, hourly amounts you take and aim for)`
                    : 'not permitted'}
                  <br />
                  Change nutrition settings:{' '}
                  {chosenRaces.length > 0 && allowNutritionChanges
                    ? 'permitted, to add or change products, carry capacity, preferences and the hourly amounts you take and aim for (never to remove a product)'
                    : 'not permitted'}
                  <br />
                  Race scenarios:{' '}
                  {chosenRaces.length > 0 && allowRaceScenarios
                    ? 'shared, with the effort, weather and weather note of the race plan, and the assistant can propose new ones (never applied to the plan)'
                    : 'not shared, and none can be proposed'}
                  <br />
                  Can also read profile, goals, availability, zones, training, events, injuries,
                  activities and health in this period.
                  <br />
                  Private notes: {planningNotes ? 'included' : 'excluded'}
                </>
              ) : (
                'Not permitted. Analysis only.'
              )}
            </dd>
          </div>
          <div>
            <dt>Expires</dt>
            <dd>
              {publicDemo
                ? '1 hour after approval, or sooner if you sign out or the demo resets.'
                : expiryLabels[expiryHours] + ' after approval. Disconnect anytime.'}
            </dd>
          </div>
        </dl>
        <p>
          {planning
            ? 'Only you can apply changes, after reviewing the exact proposal in Agent workspace.'
            : history
              ? 'This connection is read-only. It cannot submit proposals or change your training.'
              : 'Choose a history period or allow training proposals to connect.'}
        </p>
      </section>
      <p className="form-footnote">
        Your external agent may send shared data to its model provider. Secrets, raw provider
        payloads and GPS are always excluded.
      </p>
    </div>
  );
}
