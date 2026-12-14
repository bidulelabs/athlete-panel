'use client';

import type { WorkoutStep } from '@athlete-panel/contracts';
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
function targetLabel(target: NonNullable<Interval['target']>, units: 'metric' | 'imperial') {
  if (target.kind === 'powerPercentFtp') return `${target.percent}% FTP`;
  if (target.kind === 'powerRampPercentFtp')
    return `${target.startPercent}% → ${target.endPercent}% FTP`;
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

export function WorkoutPrescription({
  steps,
  units,
}: {
  steps: WorkoutStep[];
  units: 'metric' | 'imperial';
}) {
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
              <ol role="list">
                {step.steps.map((child, childIndex) => (
                  <IntervalDetails key={childIndex} step={child} units={units} />
                ))}
              </ol>
            </li>
          ) : (
            <IntervalDetails key={index} step={step} units={units} />
          ),
        )}
      </ol>
    </section>
  );
}
