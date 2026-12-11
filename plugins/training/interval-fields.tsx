'use client';
import { cloneElement, useId, useRef, useState, type ReactElement } from 'react';
import { Button, Field, Input, NativeSelect, Textarea } from '@athlete-panel/ui';
import { X } from 'lucide-react';
import type { WorkoutIssue, WorkoutStep } from '@athlete-panel/contracts';
import {
  formatPace,
  paceKeepingOrder,
  pacePattern,
  secondsPerKilometerFromPace,
  type Units,
} from './pace';
import { unitFieldTextKeepingTyped } from './unit-field';
type Interval = Exclude<WorkoutStep, { kind: 'repeat' }>;
type Target = NonNullable<Interval['target']>;
const numeric = (n: number | null) => (n === null || !Number.isFinite(n) ? '' : n);

export function IssueText({
  issues,
  path,
  changeToTime,
  id,
}: {
  issues: WorkoutIssue[];
  path: string;
  changeToTime?: () => void;
  id?: string;
}) {
  const matches = issues.filter((i) => i.path === path);
  if (!matches.length) return null;
  return (
    <div id={id} className="muted-text">
      {matches.map((i, index) => (
        <p key={index}>
          {i.message} {i.link && <a href={i.link.href}>{i.link.label}</a>}{' '}
          {i.fix === 'change-to-time' && changeToTime && (
            <Button variant="link" type="button" onClick={changeToTime}>
              Change to time
            </Button>
          )}
        </p>
      ))}
    </div>
  );
}
export function CheckedField({
  label,
  hint,
  issues,
  path,
  changeToTime,
  children,
}: {
  label: string;
  hint?: string;
  issues: WorkoutIssue[];
  path: string;
  changeToTime?: () => void;
  children: ReactElement<{ 'aria-describedby'?: string }>;
}) {
  const id = useId();
  return (
    <div className="prescription-field">
      <Field label={label} hint={hint}>
        {cloneElement(children, {
          'aria-describedby': issues.some((i) => i.path === path) ? id : undefined,
        })}
      </Field>
      <IssueText id={id} issues={issues} path={path} changeToTime={changeToTime} />
    </div>
  );
}
function newTarget(kind: Target['kind'] | ''): Target | null {
  if (!kind) return null;
  if (kind === 'powerPercentFtp') return { kind, percent: NaN };
  if (kind === 'powerRampPercentFtp') return { kind, startPercent: NaN, endPercent: NaN };
  return { kind, min: NaN, max: NaN };
}
function PaceField({
  label,
  secondsPerKilometer,
  units,
  path,
  issues,
  onChange,
}: {
  label: string;
  secondsPerKilometer: number;
  units: Units;
  path: string;
  issues: WorkoutIssue[];
  onChange: (secondsPerKilometer: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const storedPaceText = formatPace(secondsPerKilometer, units);
  const typedMatchesStored =
    typed !== null &&
    Object.is(secondsPerKilometerFromPace(typed, units) ?? NaN, secondsPerKilometer);
  return (
    <CheckedField path={path} issues={issues} label={label}>
      <Input
        required
        type="text"
        autoComplete="off"
        maxLength={6}
        placeholder="m:ss"
        pattern={typedMatchesStored ? pacePattern : undefined}
        title="Minutes and seconds with two digits of seconds, like 5:30"
        value={typedMatchesStored ? typed : storedPaceText}
        onChange={(e) => {
          setTyped(e.target.value);
          onChange(secondsPerKilometerFromPace(e.target.value, units) ?? NaN);
        }}
      />
    </CheckedField>
  );
}
export function IntervalRow({
  step,
  onChange,
  onRemove,
  path,
  issues,
  cycling,
  units,
}: {
  step: Interval;
  onChange: (step: Interval) => void;
  onRemove: () => void;
  path: string;
  issues: WorkoutIssue[];
  cycling: boolean;
  units: Units;
}) {
  const measure = step.endsOnLapButton
    ? 'lapButton'
    : step.distanceMeters !== null
      ? 'distance'
      : 'time';
  const [typedMinutes, setTypedMinutes] = useState('');
  const timeInput = useRef<HTMLInputElement>(null);
  const target = step.target;
  const targetField = (
    key: 'min' | 'max' | 'percent' | 'startPercent' | 'endPercent',
    label: string,
    value: number,
  ) => (
    <CheckedField path={path + '.target.' + key} issues={issues} label={label}>
      <Input
        required
        type="number"
        step="any"
        min="0"
        value={numeric(value)}
        onChange={(e) => {
          if (target) onChange({ ...step, target: { ...target, [key]: e.target.valueAsNumber } });
        }}
      />
    </CheckedField>
  );
  const changeToTime = () => {
    onChange({ ...step, durationSeconds: null, distanceMeters: null, endsOnLapButton: undefined });
    requestAnimationFrame(() => timeInput.current?.focus());
  };
  return (
    <div className="interval-editor-row">
      <Field label="Phase">
        <NativeSelect
          value={step.kind}
          onChange={(e) => onChange({ ...step, kind: e.target.value as Interval['kind'] })}
        >
          <option value="warmup">Warm up</option>
          <option value="work">Work</option>
          <option value="recovery">Recovery</option>
          <option value="cooldown">Cool down</option>
        </NativeSelect>
      </Field>
      {measure === 'lapButton' ? (
        <div />
      ) : (
        <CheckedField
          label={measure === 'distance' ? 'Distance · meters' : 'Duration · minutes'}
          path={path + '.durationSeconds'}
          issues={issues}
        >
          <Input
            ref={timeInput}
            required
            type="number"
            min="0.01"
            step="any"
            value={
              measure === 'distance'
                ? numeric(step.distanceMeters)
                : step.durationSeconds === null
                  ? ''
                  : unitFieldTextKeepingTyped(typedMinutes, step.durationSeconds, 60)
            }
            onChange={(e) => {
              if (measure !== 'distance') setTypedMinutes(e.target.value);
              onChange({
                ...step,
                ...(measure === 'distance'
                  ? { distanceMeters: e.target.valueAsNumber }
                  : {
                      durationSeconds: e.target.value === '' ? null : e.target.valueAsNumber * 60,
                    }),
              });
            }}
          />
        </CheckedField>
      )}
      <CheckedField
        label="Measure"
        path={path + (step.endsOnLapButton ? '.endsOnLapButton' : '.distanceMeters')}
        issues={issues}
        changeToTime={changeToTime}
      >
        <NativeSelect
          value={measure}
          onChange={(e) =>
            onChange({
              ...step,
              durationSeconds: e.target.value === 'time' ? 300 : null,
              distanceMeters: e.target.value === 'distance' ? 1000 : null,
              endsOnLapButton: e.target.value === 'lapButton' || undefined,
            })
          }
        >
          <option value="time">Time</option>
          <option value="distance">Distance</option>
          <option value="lapButton">Lap button</option>
        </NativeSelect>
      </CheckedField>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="icon-button"
        aria-label="Remove interval"
        onClick={onRemove}
      >
        <X size={15} />
      </Button>
      <div className="interval-target">
        <CheckedField label="Effort target" issues={issues} path={path + '.target'}>
          <NativeSelect
            value={target?.kind ?? ''}
            onChange={(e) =>
              onChange({ ...step, target: newTarget(e.target.value as Target['kind'] | '') })
            }
          >
            <option value="">No target</option>
            <option value="heartRateBpm">Heart rate · bpm</option>
            <option value="powerWatts">Power · watts</option>
            {(cycling || target?.kind === 'powerPercentFtp') && (
              <option value="powerPercentFtp">Fixed power · % FTP</option>
            )}
            {(cycling || target?.kind === 'powerRampPercentFtp') && (
              <option value="powerRampPercentFtp">Power ramp · % FTP</option>
            )}
            <option value="paceSecondsPerKilometer">
              Pace · min/{units === 'imperial' ? 'mi' : 'km'}
            </option>
            <option value="rpe">RPE · 1–10</option>
          </NativeSelect>
        </CheckedField>
        {target &&
          (target.kind === 'powerPercentFtp' ? (
            targetField('percent', 'Power · % FTP', target.percent)
          ) : target.kind === 'powerRampPercentFtp' ? (
            <>
              {targetField('startPercent', 'Start · % FTP', target.startPercent)}
              {targetField('endPercent', 'End · % FTP', target.endPercent)}
            </>
          ) : target.kind === 'paceSecondsPerKilometer' ? (
            <>
              {(['min', 'max'] as const).map((key) => (
                <PaceField
                  key={key}
                  label={key === 'min' ? 'Minimum' : 'Maximum'}
                  secondsPerKilometer={target[key]}
                  units={units}
                  path={path + '.target.' + key}
                  issues={issues}
                  onChange={(value) =>
                    onChange({
                      ...step,
                      target: {
                        ...target,
                        [key]: paceKeepingOrder(
                          key,
                          value,
                          target[key === 'min' ? 'max' : 'min'],
                          units,
                        ),
                      },
                    })
                  }
                />
              ))}
            </>
          ) : (
            <>
              {targetField('min', 'Minimum', target.min)}
              {targetField('max', 'Maximum', target.max)}
            </>
          ))}
      </div>
      <div className="interval-instructions">
        <CheckedField label="Step instructions" issues={issues} path={path + '.notes'}>
          <Textarea
            rows={1}
            value={step.notes}
            onChange={(e) => onChange({ ...step, notes: e.target.value })}
          />
        </CheckedField>
      </div>
      <IssueText issues={issues} path={path} />
    </div>
  );
}
