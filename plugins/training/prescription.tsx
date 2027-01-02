'use client';

import type { WorkoutStep } from '@athlete-panel/contracts';
import { useState } from 'react';
import { timedPowerPlan } from './power-steps';
import { DetailPage } from './record-detail';
import { Button } from '@athlete-panel/ui';
import { Repeat2 } from 'lucide-react';
import { formatPace, type Units } from './pace';

type Interval = Exclude<WorkoutStep, { kind: 'repeat' }>;
const phaseLabels = {
  warmup: 'Warm up',
  work: 'Work',
  recovery: 'Recovery',
  cooldown: 'Cool down',
};
function timeLabel(seconds: number) {
  const rounded = Math.round(seconds);
  const minutes = Math.floor(rounded / 60);
  const remainder = rounded % 60;
  return (
    [minutes ? `${minutes} min` : '', remainder ? `${remainder} sec` : '']
      .filter(Boolean)
      .join(' ') || '<1 sec'
  );
}
// One decimal place in km or miles can erase an entire pool length.
export function prescriptionDistance(meters: number | null, units: Units) {
  if (meters == null || !Number.isFinite(meters)) return '—';
  const miles = units === 'imperial';
  const metersPerUnit = miles ? 1609.344 : 1000;
  if (meters < metersPerUnit) {
    // Keep pool lengths precise, but avoid fractional yards on longer repeats.
    const length = miles ? meters / 0.9144 : meters;
    const rounded = meters <= 100 ? Number(length.toFixed(2)) : Math.round(length);
    return `${rounded || Number(length.toPrecision(3))} ${miles ? 'yd' : 'm'}`;
  }
  const length = Number((meters / metersPerUnit).toFixed(miles ? 4 : 3));
  return `${Number.isInteger(length) ? length.toFixed(1) : length} ${miles ? 'mi' : 'km'}`;
}
function endLabel(step: Interval, units: Units) {
  if (step.endsOnLapButton) return 'Until lap button';
  return step.durationSeconds !== null
    ? timeLabel(step.durationSeconds)
    : prescriptionDistance(step.distanceMeters, units);
}
function percent(n: number) {
  return (Number(n.toFixed(1)) || n) + '%';
}
function targetLabel(target: NonNullable<Interval['target']>, units: 'metric' | 'imperial') {
  if (target.kind === 'powerPercentFtp') return percent(target.percent) + ' FTP';
  if (target.kind === 'powerRampPercentFtp')
    return percent(target.startPercent) + ' → ' + percent(target.endPercent) + ' FTP';
  const range = (format: (value: number) => string) =>
    target.min === target.max ? format(target.min) : `${format(target.min)}–${format(target.max)}`;
  if (target.kind === 'paceSecondsPerKilometer') {
    return `${range((value) => formatPace(value, units))} / ${units === 'imperial' ? 'mi' : 'km'}`;
  }
  const value = range((value) => String(value));
  return target.kind === 'powerWatts'
    ? `${value} W`
    : target.kind === 'heartRateBpm'
      ? `${value} bpm`
      : `RPE ${value} / 10`;
}
export function ridePhases(steps: WorkoutStep[]) {
  if (steps.length < 2) return null;
  const plan = timedPowerPlan(steps);
  if (!plan) return null;
  const { phases } = plan;
  return phases.length > 3
    ? steps.length + ' power steps'
    : phases
        .map((p) => timeLabel(p.duration) + ' ' + phaseLabels[p.kind].toLowerCase())
        .join(' · ');
}
/** A short prescription cue; the inspector remains the complete source of detail. */
export function prescriptionPreview(steps: WorkoutStep[], units: 'metric' | 'imperial') {
  const main =
    steps.find(
      (step) => step.kind === 'repeat' && step.steps.some((child) => child.kind === 'work'),
    ) ?? steps.find((step) => step.kind === 'work');
  const work = main?.kind === 'repeat' ? main.steps.find((step) => step.kind === 'work') : main;
  if (!work)
    return steps.length ? `${steps.length} session ${steps.length === 1 ? 'step' : 'steps'}` : '';
  return `${main?.kind === 'repeat' ? `${main.times} × ` : ''}${endLabel(work, units)}${work.target ? ` · ${targetLabel(work.target, units)}` : ''}`;
}

function IntervalDetails({ step, units }: { step: Interval; units: 'metric' | 'imperial' }) {
  return (
    <li className="prescription-step">
      <div className="prescription-line">
        <span>{phaseLabels[step.kind]}</span>
        <div className="prescription-values">
          <strong>{endLabel(step, units)}</strong>
          {step.target && (
            <span className="prescription-target">{targetLabel(step.target, units)}</span>
          )}
        </div>
      </div>
      {step.notes && <p className="prescription-note">{step.notes}</p>}
    </li>
  );
}

function minute(n: number) {
  return String(Math.floor(n / 60)) + (n % 60 ? ':' + String(n % 60).padStart(2, '0') : '');
}

function powerRows(steps: WorkoutStep[], ftp?: number | null) {
  return timedPowerPlan(steps, ftp)?.rows.map(({ step, start, end, watts, percentages }) => ({
    step,
    minutes: minute(start) + '–' + minute(end),
    watts:
      watts &&
      (percentages ? watts.map((w) => Math.round(w) || '<1').join('→') : watts.join('–')) + ' W',
    percentages: percentages && percentages.map((p) => percent(p).slice(0, -1)).join(' → ') + '%',
  }));
}

function RepeatInstructions({
  step,
  units,
}: {
  step: Extract<WorkoutStep, { kind: 'repeat' }>;
  units: Units;
}) {
  const [expanded, toggle] = useState(false);
  const steps = step.steps.map((child, index) => (
    <IntervalDetails key={index} step={child} units={units} />
  ));
  return (
    <>
      <ol role="list">{steps}</ol>
      {step.times > 1 && (
        <details className="session-disclosure" onToggle={(e) => toggle(e.currentTarget.open)}>
          <summary>All {step.times} repeats</summary>
          {expanded &&
            Array.from({ length: step.times }, (_, i) => (
              <div key={i}>
                <strong>
                  Repeat {i + 1} of {step.times}
                </strong>
                <ol role="list">{steps}</ol>
              </div>
            ))}
        </details>
      )}
    </>
  );
}

export function WorkoutPrescription({
  ftp,
  expanded,
  steps,
  units,
}: {
  steps: WorkoutStep[];
  units: Units;
  ftp?: number | null;
  expanded?: boolean;
}) {
  const [detail, show] = useState<number>();
  const targets = steps.length > 1 && powerRows(steps, ftp);
  const selected = targets && detail != null ? targets[detail] : undefined;
  if (targets)
    return (
      <section className="inspector-section prescription" aria-label="Workout prescription">
        <h3>Power targets</h3>
        <div className="power-labels">
          <span>Min</span>
          <span>Target</span>
          <span>FTP</span>
        </div>
        <ol className="power-rows" role="list">
          {targets.map(({ minutes, watts, percentages }, i) => (
            <li key={minutes}>
              <button
                type="button"
                aria-label={
                  'Step ' +
                  (i + 1) +
                  ' · ' +
                  phaseLabels[targets[i]!.step.kind] +
                  ' · ' +
                  minutes +
                  ' min · ' +
                  [watts, percentages && percentages + ' FTP'].filter(Boolean).join(' · ')
                }
                onClick={() => show(i)}
              >
                <span>{minutes}</span>
                <strong>{watts ?? percentages}</strong>
                <span>
                  {watts && percentages} <span aria-hidden> ›</span>
                </span>
              </button>
              {expanded && <p>{targets[i]!.step.notes || phaseLabels[targets[i]!.step.kind]}</p>}
            </li>
          ))}
        </ol>
        {selected && detail != null && (
          <DetailPage
            title={'Step ' + (detail + 1) + ' of ' + targets.length}
            subtitle={phaseLabels[selected.step.kind] + ' · ' + selected.minutes + ' min'}
            close={() => show(undefined)}
            actions={
              <>
                <Button variant="outline" disabled={!detail} onClick={() => show(detail - 1)}>
                  Previous step
                </Button>
                <Button
                  onClick={() => show(detail + 1 === targets.length ? undefined : detail + 1)}
                >
                  {detail + 1 === targets.length ? 'Done' : 'Next step'}
                </Button>
              </>
            }
          >
            <div aria-live="polite">
              <h3 className="step-watts">{selected.watts ?? selected.percentages}</h3>
              <p>
                {timeLabel(selected.step.durationSeconds!)}
                {selected.percentages && ' · ' + selected.percentages + ' FTP'}
              </p>
              {selected.percentages && (
                <p className="form-footnote">Zwift uses its own FTP for percentage targets.</p>
              )}
              {selected.step.notes && <p className="record-copy">{selected.step.notes}</p>}
            </div>
          </DetailPage>
        )}
        {!!ftp &&
          steps.some(
            (s) =>
              s.kind !== 'repeat' &&
              (s.target?.kind === 'powerPercentFtp' || s.target?.kind === 'powerRampPercentFtp'),
          ) && <p>Watts at {ftp} W FTP · rounded for display</p>}
      </section>
    );
  return (
    <section className="inspector-section prescription" aria-label="Workout prescription">
      <h3>Session steps</h3>
      <ol className="prescription-list" role="list">
        {steps.map((step, index) =>
          step.kind === 'repeat' ? (
            <li key={index} className="prescription-repeat">
              <strong className="prescription-repeat-label">
                <Repeat2 size={16} aria-hidden="true" /> Repeat {step.times} times
              </strong>
              <RepeatInstructions step={step} units={units} />
            </li>
          ) : (
            <IntervalDetails key={index} step={step} units={units} />
          ),
        )}
      </ol>
    </section>
  );
}
