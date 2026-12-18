import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  Infinity as Unlimited,
  Pencil,
  RotateCcw,
  X,
  ZoomIn,
  ChevronDown,
} from 'lucide-react';
import { zoneNumber } from '../../plugins/training/public/shared';
import { type TrainerSessionState as Ride } from './engine';
import {
  biasAt,
  brief,
  cadence,
  label,
  leaveBlock,
  extensionEnd,
  modes,
  settings,
  validationError,
  type IntervalDraft,
} from './intervals';
import { formatClock as time } from './cockpit-parts';
import { zoneColor, type Selection } from './ride-graph';
import type { TracePoint } from './recording';
import type { RideMode } from './timeline';

export function RideSheet({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="hb-sheet"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button aria-label="Close panel" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Inspector({
  s,
  selection: q,
  update,
  apply,
  jump,
  zoom,
  restore,
  capable,
}: {
  s: Ride;
  selection: Selection;
  update: (v: Selection | null) => void;
  apply: () => void;
  jump: () => void;
  zoom: () => void;
  restore: () => void;
  capable: (mode: RideMode) => boolean;
}) {
  const { index: i, draft: d, expanded } = q,
    seg = s.plan.segments[i]!;
  const past = i < s.segmentIndex || s.status === 'completed';
  const [error, setError] = useState('');
  const change = (patch: Partial<IntervalDraft>) => {
    setError('');
    update({ ...q, draft: { ...d, ...patch } });
  };
  const submit = () => {
    const err = validationError(
      d,
      i === s.segmentIndex && !extensionEnd(s) ? s.segmentElapsedMs : 0,
    );
    if (err || !capable(d.mode)) {
      setError(err || 'Unsupported trainer mode.');
      return;
    }
    apply();
  };
  const [empty, setEmpty] = useState<string | null>(null);
  function field(
    name: string,
    key: Exclude<keyof IntervalDraft, 'hold' | 'mode' | 'duration'> | 'minutes' | 'seconds',
    min: number,
    max: number,
    step = 1,
  ) {
    const duration = d.duration ?? 0;
    const value =
      key === 'minutes' ? Math.floor(duration / 60) : key === 'seconds' ? duration % 60 : d[key];
    return (
      <label>
        {name}
        <input
          type="number"
          step={step}
          min={min}
          max={max}
          required
          value={empty === key ? '' : value}
          onBlur={() => setEmpty(null)}
          onChange={(e) => {
            const n = e.currentTarget.valueAsNumber;
            if (!Number.isFinite(n)) {
              setEmpty(key);
              return;
            }
            setEmpty(null);
            if ((key === 'seconds' || key === 'minutes') && !e.currentTarget.validity.valid) return;
            if (key === 'minutes' || key === 'seconds') {
              const valid = Number.isFinite(duration) ? duration : 0;
              change({
                duration:
                  key === 'minutes' ? n * 60 + (valid % 60) : Math.floor(valid / 60) * 60 + n,
              });
            } else change({ [key]: n });
          }}
        />
      </label>
    );
  }
  const different = JSON.stringify(settings(s, seg)) !== JSON.stringify(d);
  return (
    <div className="hb-inspector">
      <div className="hb-actions">
        <button className="hb-picked" onClick={zoom} title="Zoom selected interval">
          <span>
            <strong>
              {past ? 'History' : i === s.segmentIndex ? 'Current' : 'Selected'} · {label(seg)}{' '}
              {different ? '*' : ''}
            </strong>
            <small>
              {brief(d, biasAt(s, i), seg)} · {d.duration === null ? 'Open' : time(d.duration)} ·{' '}
              {cadence(d)} · {modes[d.mode]}
              {past
                ? ' · Rode ' +
                  time(
                    (s.history[i]?.ms ?? 0) / 1000 +
                      (i === s.segmentIndex ? s.segmentElapsedMs / 1000 : 0),
                  )
                : different
                  ? ' · Preview'
                  : ''}
            </small>
          </span>
          <ZoomIn />
        </button>
        {!past && (
          <>
            {d.duration !== null && (
              <button
                aria-label="Unlimited for selected block"
                aria-pressed={d.hold}
                onClick={() => change({ hold: !d.hold })}
              >
                <Unlimited />
              </button>
            )}
            <button onClick={() => update({ ...q, expanded: !expanded })} aria-expanded={expanded}>
              {expanded ? <ChevronDown /> : <Pencil />}
              {expanded ? 'Less' : 'Edit'}
            </button>
            <button
              className="hb-primary"
              disabled={!different}
              type={expanded ? 'submit' : 'button'}
              form={expanded ? 'hb-edit' : undefined}
              onClick={expanded ? undefined : submit}
            >
              <Check />
              Apply
            </button>
          </>
        )}
        {i !== s.segmentIndex && s.status !== 'completed' && (
          <button onClick={jump}>{past ? 'Ride again' : 'Jump'}</button>
        )}
        {!past && (
          <button aria-label="Restore this interval" onClick={restore}>
            <RotateCcw />
          </button>
        )}
        <button aria-label="Close selection" onClick={() => update(null)}>
          <X />
        </button>
      </div>
      {expanded && !past && (
        <form
          id="hb-edit"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label>
            Mode
            <select value={d.mode} onChange={(e) => change({ mode: e.target.value as RideMode })}>
              {(Object.keys(modes) as RideMode[]).map((k) => (
                <option key={k} value={k} disabled={!capable(k)}>
                  {modes[k]}
                </option>
              ))}
            </select>
          </label>
          {d.mode === 'erg' ? (
            <>
              {field('Watts', 'watts', 1, 3000)}
              {d.endWatts != null && field('End W', 'endWatts', 1, 3000)}
              {field('Intensity %', 'scale', 50, 150)}
            </>
          ) : d.mode === 'slope' ? (
            field('Grade %', 'grade', -10, 20, 0.5)
          ) : d.mode === 'resistance' ? (
            field('Load %', 'load', 5, 80)
          ) : (
            field('Target bpm', 'bpm', 90, 180)
          )}
          {d.duration !== null && (
            <>
              {field('Minutes', 'minutes', 0, 120)}
              {field('Seconds', 'seconds', 0, 59)}
            </>
          )}
          {field('Min rpm', 'low', 0, 180)}
          {field('Max rpm', 'high', 0, 180)}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function summary(s: Ride, trace: TracePoint[]) {
  const values = (key: 'power' | 'heart' | 'cadence') =>
    trace.map((p) => p[key]).filter((n): n is number => n !== null);
  const p = values('power'),
    h = values('heart'),
    c = values('cadence');
  const mean = (a: number[]) =>
    a.length ? Math.round(a.reduce((n, x) => n + x, 0) / a.length) : '—';
  const peak = (a: number[]) => (a.length ? Math.max(...a) : '—');
  const seconds = Math.ceil(s.totalElapsedMs / 1000);
  let sum = 0,
    fourth = 0;
  const continuous = p.length === seconds && seconds >= 30 && trace.every((v, i) => i === v.second);
  if (continuous)
    p.forEach((value, i) => {
      sum += value - (p[i - 30] ?? 0);
      if (i >= 29) fourth += (sum / 30) ** 4;
    });
  let extra = 0,
    covered = 0,
    count = 0;
  const mods: string[] = [];
  s.plan.segments.forEach((seg, i) => {
    const v =
      i === s.segmentIndex ? leaveBlock(s, i, s.segmentElapsedMs, !s.endedEarly) : s.history[i];
    if (v?.completed) count++;
    extra += v?.extraMs ?? 0;
    covered += Math.min((v?.ms ?? 0) / 1000, seg.durationSeconds ?? 0);
    if (seg.settings || v?.extraMs || (v && v.bias !== 100)) mods.push(label(seg));
  });
  const percent = s.endedEarly
    ? Math.min(
        99,
        Math.floor(
          100 *
            (s.plan.hasOpenSegments
              ? count / s.plan.segments.length
              : covered / Math.max(1, s.plan.timedTotalSeconds)),
        ),
      )
    : 100;
  return {
    p,
    h,
    percent,
    extra,
    count,
    mods,
    stats: {
      'Avg power': mean(p) + ' W',
      'Max power': peak(p) + ' W',
      Normalized: (continuous ? Math.round((fourth / (seconds - 29)) ** 0.25) : '—') + ' W',
      'Avg HR': mean(h) + ' bpm',
      'Max HR': peak(h) + ' bpm',
      'Avg cadence': mean(c) + ' rpm',
    },
  };
}
export function RideSummary({
  s,
  trace,
  zones,
  heartZones,
}: {
  s: Ride;
  trace: TracePoint[];
  zones: readonly number[];
  heartZones: readonly number[];
}) {
  const r = summary(s, trace);
  const bars = (numbers: number[], bounds: readonly number[]) => {
    if (!bounds.length || !numbers.length) return <p>No zone data</p>;
    const times = Array<number>(bounds.length + 1).fill(0);
    for (const n of numbers) times[zoneNumber(n, bounds)! - 1]!++;
    return times.map((n, i) => (
      <div className="hb-bar" key={i}>
        Z{i + 1}
        <span>
          <i style={{ width: (100 * n) / numbers.length + '%', background: zoneColor(i + 1) }} />
        </span>
        {time(n)}
      </div>
    ));
  };
  return (
    <>
      <h3>{s.plan.title}</h3>
      <strong className="hb-result">
        {time(Math.ceil(s.totalElapsedMs / 1000))} · {r.percent}%
      </strong>
      <p>
        {s.original.hasOpenSegments ? 'Open ride' : time(s.original.timedTotalSeconds) + ' planned'}{' '}
        · +{time(r.extra / 1000)} extended
      </p>
      <div className="hb-stats">
        {Object.entries(r.stats).map(([k, v]) => (
          <div key={k}>
            {k}
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <h3>
        {r.count} / {s.plan.segments.length} intervals completed
      </h3>
      <p>
        {r.mods.length ? r.mods.length + ' modified · ' + r.mods.join(', ') : 'Original targets'}
      </p>
      <h3>Time in power zones</h3>
      {bars(r.p, zones)}
      <h3>Time in heart-rate zones</h3>
      {bars(r.h, heartZones)}
      <p>Only sampled seconds count towards zone totals.</p>
    </>
  );
}
