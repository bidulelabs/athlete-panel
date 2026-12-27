'use client';

import { useLayoutEffect, useState } from 'react';
import { Bike } from 'lucide-react';
import {
  Button,
  EmptyState,
  ErrorMessage,
  Field,
  Input,
  NativeSelect,
  Skeleton,
  distance,
  duration,
  useDraftNavigation,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  bikeSetupSchema,
  defaultBikeSetup,
  pacingObjectiveLabels,
  pacingObjectives,
  type BikeSetup,
  type CyclingPacing,
  type CyclingPacingPlan,
  type PacingObjective,
  type PacingSection,
} from '@athlete-panel/contracts';
import { ForecastControl, ForecastPanel, readForecast } from './forecast-view';
import { PacingProfile, WorkCapacityTrace } from './pacing-figure';
import { finishTime } from './presentation';
import { useRaceAction } from './use-analysis';
import type { useCyclingPacing } from './use-cycling-pacing';
import './pacing.css';

const kindNames = {
  climb: 'Climb',
  descent: 'Descent',
  flat: 'Flat',
  rolling: 'Rolling',
} as const;
const confidenceWords = {
  low: 'low confidence',
  fair: 'fair confidence',
  good: 'good confidence',
} as const;

const setupFields = [
  {
    key: 'totalMassKg' as const,
    label: 'Total mass (kg)',
    step: '0.5',
    hint: 'Rider, bike, kit, bottles and food together.',
  },
  {
    key: 'cdaSquareMeters' as const,
    label: 'CdA (m²)',
    step: '0.005',
    hint: 'Frontal drag area in your race position. An entry, not a measurement.',
  },
  {
    key: 'drivetrainLossPercent' as const,
    label: 'Drivetrain loss (%)',
    step: '0.1',
    hint: 'Power lost between the pedals and the road.',
  },
];

/**
 * Hours and minutes as a count of seconds, or null when the text is not a time to arrive by.
 *
 * `0:00` parsed as zero, which passed the client's own check and then failed the server's
 * `positive()` — a saved plan refused with a schema error instead of a sentence.
 */
export function hoursFieldSeconds(text: string) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(text.trim());
  if (!match) return null;
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60;
  return seconds > 0 ? seconds : null;
}
/**
 * The field's own text. The minutes are floored, not rounded: rounding turned 3590 seconds
 * into `0:60`, which is not a time and which `hoursFieldSeconds` will not read back.
 */
export const hoursFieldText = (seconds: number | null) =>
  seconds === null
    ? ''
    : `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}`;

export type Draft = { setup: BikeSetup; objective: PacingObjective; arriveBy: string };

const draftFrom = (value: CyclingPacing): Draft => ({
  setup: value.setup,
  objective: value.objective,
  arriveBy: hoursFieldText(value.arriveBySeconds),
});

function SectionRows({
  sections,
  units,
  selectedId,
  onSelect,
}: {
  sections: PacingSection[];
  units: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="pacing-section-list">
      {sections.map((section) => (
        <button
          type="button"
          key={section.id}
          className="pacing-section-row"
          data-kind={section.kind}
          data-selected={section.id === selectedId || undefined}
          onClick={() => onSelect(section.id)}
        >
          <strong className="pacing-section-index">{section.index + 1}</strong>
          <span className="pacing-section-where">
            {distance(section.fromMeters, units)}–{distance(section.toMeters, units)}
            <span className="pacing-section-kind">
              {kindNames[section.kind]} · {section.gradePercent > 0 ? '+' : ''}
              {section.gradePercent.toFixed(1)}%
            </span>
          </span>
          <span className="pacing-section-power">
            {section.targetWatts ? (
              <>
                <strong>
                  {section.targetWatts.low}–{section.targetWatts.high} W
                </strong>
                <span className="pacing-section-kind">{section.speedKmh.toFixed(1)} km/h</span>
              </>
            ) : (
              <>
                <strong>Coast</strong>
                <span className="pacing-section-kind">
                  up to {section.speedKmh.toFixed(1)} km/h
                </span>
              </>
            )}
          </span>
          <span className="pacing-section-time">
            <strong>{finishTime(section.seconds)}</strong>
            <span className="pacing-section-kind">
              {finishTime(section.lowSeconds)}–{finishTime(section.highSeconds)}
            </span>
          </span>
          <span className="pacing-section-time">
            <strong>{finishTime(section.arrivalSeconds)}</strong>
            <span className="pacing-section-kind">at the end</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function PlanSummary({ plan }: { plan: CyclingPacingPlan }) {
  return (
    <div className="pacing-summary">
      <div className="pacing-figure-cell">
        <span className="pacing-figure-label">Finish</span>
        <strong className="pacing-figure-value">{finishTime(plan.seconds)}</strong>
        <span className="pacing-figure-note">
          {finishTime(plan.lowSeconds)}–{finishTime(plan.highSeconds)}
        </span>
      </div>
      <div className="pacing-figure-cell">
        <span className="pacing-figure-label">Average power</span>
        <strong className="pacing-figure-value">{plan.averageWatts} W</strong>
        <span className="pacing-figure-note">{plan.normalizedWatts} W by section weighting</span>
      </div>
      <div className="pacing-figure-cell">
        <span className="pacing-figure-label">Critical power</span>
        <strong className="pacing-figure-value">
          {Math.round(plan.model.criticalPowerWatts)} W
        </strong>
        <span className="pacing-figure-note">
          {(plan.model.workCapacityJoules / 1000).toFixed(1)} kJ above it
        </span>
      </div>
      <div className="pacing-figure-cell">
        <span className="pacing-figure-label">Reserve at its lowest</span>
        <strong className="pacing-figure-value">
          {Math.round((plan.lowestWorkCapacityJoules / plan.model.workCapacityJoules) * 100)}%
        </strong>
        <span className="pacing-figure-note">
          {(plan.lowestWorkCapacityJoules / 1000).toFixed(1)} kJ left
        </span>
      </div>
      <div className="pacing-figure-cell">
        <span className="pacing-figure-label">Built on</span>
        {/* A seeded model owes nothing to the rides with power, so it must not count them:
            the cell used to read "12 rides · good confidence" over a figure typed by hand. */}
        {plan.model.source === 'profile-ftp' ? (
          <>
            <strong className="pacing-figure-value">Your FTP</strong>
            <span className="pacing-figure-note">typed, not measured</span>
          </>
        ) : (
          <>
            <strong className="pacing-figure-value">{plan.meteredRideCount} rides</strong>
            <span className="pacing-figure-note">
              with power · {confidenceWords[plan.confidence]}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

export function PacingPlanView({ plan, units }: { plan: CyclingPacingPlan; units: string }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  return (
    <>
      <PlanSummary plan={plan} />
      <PacingProfile plan={plan} units={units} selectedId={selectedId} onSelect={setSelectedId} />
      <WorkCapacityTrace plan={plan} />
      <h3>Section by section</h3>
      <SectionRows
        sections={plan.sections}
        units={units}
        selectedId={selectedId}
        onSelect={setSelectedId}
      />
      <h3>What this plan assumes</h3>
      <ul className="pacing-explanations">
        {plan.explanations.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="pacing-note">
        Total course time {duration(plan.seconds)}. Nothing here writes a workout or changes your
        profile.
      </p>
    </>
  );
}

function PacingControls({
  current,
  busy,
  onChange,
}: {
  current: Draft;
  busy: boolean;
  onChange: (next: Partial<Draft>) => void;
}) {
  return (
    <div className="pacing-controls">
      <Field label="Objective" hint="Each objective gives a target range per section.">
        <NativeSelect
          value={current.objective}
          disabled={busy}
          onChange={(event) => onChange({ objective: event.target.value as PacingObjective })}
        >
          {pacingObjectives.map((objective) => (
            <option key={objective} value={objective}>
              {pacingObjectiveLabels[objective]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {current.objective === 'arrive-by' && (
        <Field label="Arrive by (h:mm)" hint="Time from the start, not a clock time.">
          <Input
            value={current.arriveBy}
            inputMode="numeric"
            placeholder="6:30"
            readOnly={busy}
            onChange={(event) => onChange({ arriveBy: event.target.value })}
          />
        </Field>
      )}
      {setupFields.map((field) => (
        <Field key={field.key} label={field.label} hint={field.hint}>
          <Input
            type="number"
            step={field.step}
            inputMode="decimal"
            value={String(current.setup[field.key])}
            readOnly={busy}
            onChange={(event) =>
              onChange({ setup: { ...current.setup, [field.key]: Number(event.target.value) } })
            }
          />
        </Field>
      ))}
    </div>
  );
}

/** Loads the saved plan for one race and keeps a stale response from a previous race out. */
/** What stops the entries being saved, in one sentence, or null when they are usable. */
export function draftProblem(current: Draft, arriveBySeconds: number | null) {
  if (!bikeSetupSchema.safeParse(current.setup).success)
    return 'Check the mass, CdA and drivetrain loss. Each stays inside its stated range.';
  return current.objective === 'arrive-by' && arriveBySeconds === null
    ? 'Set the time to arrive by as hours and minutes, such as 6:30.'
    : null;
}

/** Says plainly where an unsaved setup came from, so a suggestion is never read as a fact. */
export function SetupNotice({
  setupSource,
  edited,
}: {
  setupSource: CyclingPacing['setupSource'];
  edited: boolean;
}) {
  if (setupSource === 'race' || edited) return null;
  return (
    <p className="pacing-note">
      {setupSource === 'previous-race'
        ? 'Mass, CdA and drivetrain loss are carried over from your previous cycling race. Save to keep them for this one.'
        : `No setup saved yet, so the stated defaults are shown (${defaultBikeSetup.totalMassKg} kg, CdA ${defaultBikeSetup.cdaSquareMeters} m², ${defaultBikeSetup.drivetrainLossPercent}% loss). Check them before you trust a watt.`}
    </p>
  );
}

export function PacingTab({
  raceId,
  request,
  units,
  onEditorChange,
  onOpenCourse,
  pacing,
  reloadAll,
  courseRevision,
}: {
  raceId: string;
  request: PluginPageProps['request'];
  units: string;
  /**
   * Reports unsaved entries upwards, so the race selector asks before dropping them. Without
   * it, switching races discarded a typed mass, CdA or arrival time without a word, while the
   * Course and Preparation tabs both asked.
   */
  onEditorChange: (dirty: boolean, busy: boolean) => void;
  onOpenCourse: () => void;
  /** Loaded by the race view, so every tab reads the same plan. */
  pacing: ReturnType<typeof useCyclingPacing>;
  /**
   * Reloads the course analysis alongside the plan. Saving here bumps the course revision
   * the Course tab holds, so reloading only the plan left that tab a revision behind and
   * its next save refused as stale.
   */
  reloadAll: (options?: { keepDraft?: boolean }) => Promise<unknown>;
  /**
   * The revision the course analysis is on. A plan is solved for one revision, and a failed
   * plan reload keeps the previous answer in the hook, so without this the tab would show
   * targets for ground that has since been replaced and would then submit their revision.
   */
  courseRevision: number;
}) {
  const { value, loadError, loading, reload, clearDraftOnReload } = pacing;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reading, setReading] = useState(false);
  clearDraftOnReload(() => setDraft(null));
  const { busy, error, setError, run } = useRaceAction(reload);
  useDraftNavigation(() => draft !== null, busy);
  const dirty = draft !== null;
  const working = busy || reading;
  useLayoutEffect(() => {
    onEditorChange(dirty, working);
    return () => onEditorChange(false, false);
  }, [dirty, working, onEditorChange]);
  // A plan the course has moved past is worse than no plan: its watts and its finish read
  // as current. Saving against it would be refused anyway, so the tab says what happened
  // and asks for a reload rather than letting the athlete act on it.
  const stale = !!value && value.revision !== courseRevision;
  if (loading && !value) return <Skeleton className="race-loading" />;
  if (!value)
    return (
      <div className="pacing-tab">
        <ErrorMessage error={loadError ?? 'Unable to load this pacing plan.'} />
        <Button variant="outline" onClick={() => void reload()}>
          Reload saved data
        </Button>
      </div>
    );
  const current = draft ?? draftFrom(value);
  const arriveBySeconds = hoursFieldSeconds(current.arriveBy);
  const change = (next: Partial<Draft>) => {
    setError(null);
    setDraft({ ...current, ...next });
  };
  const problem = draftProblem(current, arriveBySeconds);
  const readAndStore = async (point: { latitude: number; longitude: number }) => {
    setReading(true);
    try {
      const forecast = await readForecast(point);
      await request('race-analysis', 'race-weather', {
        raceId,
        expectedRevision: value.revision,
        idempotencyKey: crypto.randomUUID(),
        reading: forecast,
      });
      // Storing a forecast bumps the revision the course and the plan share, so both sides
      // are reloaded: reloading the plan alone left the parent holding the revision before
      // the reading, which reads as a replaced course — the tab then hid the very plan and
      // warnings the reading had just produced, and refused to save until a manual reload.
      // The entries stay as typed: this stored a forecast, it did not save them.
      await reloadAll({ keepDraft: true });
    } finally {
      setReading(false);
    }
  };
  const save = () =>
    run(async () => {
      await request('race-analysis', 'pacing-settings', {
        raceId,
        expectedRevision: value.revision,
        idempotencyKey: crypto.randomUUID(),
        setup: current.setup,
        objective: current.objective,
        arriveBySeconds: current.objective === 'arrive-by' ? arriveBySeconds : null,
      });
      await reloadAll();
    });
  return (
    <section className="pacing-tab" aria-labelledby="pacing-title">
      <h2 id="pacing-title">Pacing</h2>
      <p className="pacing-lead">
        The power to hold on each climb and flat, the speed and time it produces, and what the
        effort costs against what you can actually sustain — computed from your own recorded power.
      </p>
      <PacingControls current={current} busy={busy || reading} onChange={change} />
      <SetupNotice setupSource={value.setupSource} edited={draft !== null} />
      {stale && (
        <p className="pacing-problem" role="status">
          This course has changed since the plan was worked out, so the targets below are out of
          date. Reload to see the plan for the course as it stands.
        </p>
      )}
      {problem && <p className="pacing-problem">{problem}</p>}
      <ErrorMessage error={error} />
      {/* A reload that failed leaves the previous plan in place, so its error has to be
          said here and not only on the empty state, which this never reaches. */}
      <ErrorMessage error={stale ? loadError : null} />
      <div className="pacing-actions">
        <Button onClick={save} disabled={busy || reading || !!problem || stale}>
          {busy ? 'Saving…' : 'Save pacing plan'}
        </Button>
        {draft && (
          <Button variant="outline" disabled={busy || reading} onClick={() => setDraft(null)}>
            Discard changes
          </Button>
        )}
      </div>
      {draft && (
        <p className="pacing-note">
          The plan below is the saved one. Save to recompute it with these entries.
        </p>
      )}
      {stale ? (
        <div className="pacing-actions">
          <Button variant="outline" disabled={busy} onClick={() => void reloadAll()}>
            Reload the plan
          </Button>
        </div>
      ) : value.plan ? (
        <>
          <PacingPlanView plan={value.plan} units={units} />
          <h3>Weather</h3>
          {/* A stored forecast that is not shaping this plan says so here, beside the control
              that would read it again — not only in the empty state, which a race with a plan
              never shows. */}
          {value.forecastReasons.length > 0 && (
            <ul className="pacing-forecast-warnings">
              {value.forecastReasons.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          <ForecastControl
            value={value}
            busy={busy}
            reading={reading}
            draftPending={draft !== null}
            onRead={readAndStore}
          />
          {value.weather ? (
            <ForecastPanel weather={value.weather} sections={value.plan.sections} units={units} />
          ) : null}
        </>
      ) : (
        <EmptyState
          icon={<Bike size={25} />}
          title="No pacing plan yet"
          action={
            value.reasons.some((reason) => reason.includes('GPX')) ? (
              <Button variant="outline" onClick={onOpenCourse}>
                Open the course
              </Button>
            ) : undefined
          }
        >
          {value.reasons.join(' ')}
        </EmptyState>
      )}
    </section>
  );
}
