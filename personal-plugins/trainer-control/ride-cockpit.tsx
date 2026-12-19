import { useEffect, useState, type ReactNode, type Dispatch, type SetStateAction } from 'react';
import {
  Activity,
  Check,
  Crosshair,
  Flag,
  Gauge,
  HeartPulse,
  Infinity as Unlimited,
  Info,
  List,
  Minus,
  Pause,
  Play,
  Plus,
  Scan,
  Settings,
  SkipBack,
  SkipForward,
  Target,
  Timer,
  Undo2,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { clampTargetPower } from './ftms';
import { TrainerMatches } from '../../plugins/activity-records/public/client';
import { zoneNumber } from '../../plugins/training/public/shared';
import {
  type TrainerSessionState as Ride,
  finishSession,
  isSessionActive,
  jumpToSegment,
  nextSegment,
  previousSegment,
  resetSession,
  toggleUnlimited,
} from './engine';
import {
  extensionEnd,
  supportsMode,
  settings,
  label,
  modes,
  targetWatts,
  brief,
  biasAt,
  bound,
  cadence as cadenceLabel,
  canExtend,
  editInterval,
  restoreIntervals,
  pedalling,
  type IntervalDraft,
} from './intervals';
import {
  formatClock as time,
  formatGrade,
  SLOPE_PRESETS,
  ErgSlopeExplainer,
  type LoadReleaseState,
} from './cockpit-parts';
import { layerNames, RideGraph, zoneColor, type Layers, type Selection } from './ride-graph';
import { Inspector, RideSheet, RideSummary } from './ride-panels';
import type { TrainerDeviceInfo } from './transport';
import type { HeartReading } from './heart-rate';
import type { RideMode } from './timeline';
import type { Preferences } from './preferences';
import type { FreshCadence, TracePoint } from './recording';

type Props = {
  pairing: ReactNode;
  s: Ride;
  set: Dispatch<SetStateAction<Ride>>;
  prefs: Preferences;
  update: (p: Partial<Preferences>) => void;
  ftp: number | null;
  zones: readonly number[];
  heartZones: readonly number[];
  heart: HeartReading | null;
  heartName: string;
  cadence: FreshCadence | null;
  freshPower: { watts: number; at: number } | null;
  smoothed: number | null;
  speed: number | null;
  device: TrainerDeviceInfo | null;
  connected: boolean;
  blocked: boolean;
  lost: boolean;
  failed: boolean;
  release: LoadReleaseState;
  togglePlay: () => void;
  toggleFull: () => void;
  toggleMute: () => void;
  preferErg: boolean;
  toggleErg: () => void;
  trace: TracePoint[];
  saved: { id: string; date: string } | null;
  message: string;
  details: string | null;
  demo: boolean;
};
const panels = {
  reset: 'Discard this ride?',
  settings: 'Ride settings',
  list: 'Intervals',
  finish: 'Finish ride?',
  summary: 'Ride summary',
  devices: 'Devices',
};
const modeTitle = {
  erg: 'ERG · Auto-Watts',
  slope: 'Slope · Virtual Grade',
  resistance: 'Resistance',
  hr: 'HR+',
};
const modeKeys = Object.keys(modes) as RideMode[];
export function RideCockpit(props: Props) {
  const {
    s,
    set,
    prefs,
    update,
    ftp,
    zones,
    heart,
    cadence,
    speed,
    device,
    connected,
    blocked,
    lost,
    release,
    failed,
    togglePlay,
    toggleFull,
    trace,
    message,
    demo,
  } = props;
  const [panel, show] = useState<keyof typeof panels | null>(null);
  const [selection, pick] = useState<Selection | null>(null);
  const [zoom, focus] = useState<number | 'follow' | null>(null);
  const [layers, setLayers] = useState<Layers>({
    power: true,
    heart: false,
    cadence: false,
    ftp: true,
  });
  const [guide, explain] = useState(false);
  const [warning, warn] = useState('');
  const i = s.segmentIndex,
    blocks = s.plan.segments,
    seg = blocks[i]!,
    next = blocks[i + 1];
  const quick = s.plan.kind === 'quick',
    d = settings(s, seg),
    up = next ? settings(s, next) : null;
  const done = s.status === 'completed',
    active = isSessionActive(s),
    waiting = s.status === 'waitingForPower';
  const secs = s.segmentElapsedMs / 1000,
    elapsed = s.totalElapsedMs / 1000;
  const slopeOnly = !!device && !device.powerTargetSupported;
  const mode = slopeOnly && d.mode === 'erg' ? 'slope' : d.mode;
  const now = Date.now();
  const auto = canExtend(s, i, now) && !d.hold;
  const extended =
    d.duration !== null && secs >= d.duration && (d.hold || extensionEnd(s) !== null);
  const left = d.duration === null ? 0 : Math.ceil(d.duration - secs);
  const countdown = active && !waiting && !d.hold && !auto && left > 0 && left <= 3;
  const clock = extended
    ? '+' + time(secs - d.duration!)
    : time(d.duration === null ? secs : Math.max(0, left));
  const bias = biasAt(s, i),
    requested = mode === 'hr' ? s.hr.watts : targetWatts(d, bias, secs),
    watts =
      device && device.powerTargetSupported
        ? clampTargetPower(requested, device.powerRange)
        : requested;
  const rpm = cadence && now - cadence.at < 5000 ? cadence.rpm : null;
  const bpm = heart?.bpm ?? null,
    zone = zoneNumber(watts, zones);
  const remaining =
    blocks.slice(i).some((b) => b.durationSeconds === null || b.settings?.hold) || auto;
  const position = seg.startSeconds + Math.min(secs, d.duration ?? 0);
  const total = s.plan.timedTotalSeconds;
  const progress = s.plan.hasOpenSegments
    ? 'Step ' + (i + 1) + '/' + blocks.length
    : Math.floor((100 * position) / Math.max(1, total)) + '%';
  const title = quick ? 'Quick ' + modes[mode] : label(seg);
  const hrReady =
    !!bpm && connected && pedalling(s, now) && !lost && !failed && s.status === 'running';
  const status = waiting
    ? elapsed > 0
      ? 'Pedal to resume the timer'
      : 'Pedal to start the timer'
    : s.status === 'paused'
      ? !connected
        ? 'Paused · timer stopped'
        : lost
          ? 'Paused · reclaim control to release load'
          : release === 'failed'
            ? 'Paused · load release failed'
            : release === 'released'
              ? 'Paused · flywheel load released'
              : 'Paused · release unconfirmed'
      : done
        ? s.endedEarly
          ? 'Partial ride'
          : 'Ride complete'
        : s.status === 'idle'
          ? demo
            ? 'Demo rides are not saved.'
            : 'Rides save automatically'
          : demo
            ? 'Demo ride'
            : connected
              ? 'Riding · REC'
              : 'Timer only · REC';
  const capable = (mode: RideMode) => supportsMode(device, mode);
  function close() {
    pick(null);
    if (zoom !== 'follow') focus(null);
  }
  function select(index: number) {
    pick({ index, draft: settings(s, blocks[index]!), expanded: false });
    show(null);
    warn('');
    if (zoom !== null) focus(index);
  }
  useEffect(() => {
    if (done) {
      pick(null);
      show('summary');
      focus(null);
    } else pick((q) => (q && q.index <= i ? null : q));
    warn('');
  }, [i, done]);
  function restore(which: number | 'all' | 'undo') {
    const updated = restoreIntervals(s, which);
    if (s === updated) {
      warn('Restoring would shorten an interval past the time ridden. Use Next.');
      return;
    }
    set(updated);
    close();
    warn('');
  }
  function change(patch: Partial<IntervalDraft>) {
    if (done) return;
    const draft = { ...d, ...patch };
    if (!capable(draft.mode)) return;
    set((prev) =>
      prev.segmentIndex !== i
        ? prev
        : editInterval(
            patch.grade !== undefined ? { ...prev, slopePercent: patch.grade } : prev,
            i,
            draft,
          ),
    );
    if (selection?.index === i) close();
  }
  function adjust(dir: number) {
    const original = settings(s, s.original.segments[i]!);
    if (mode === 'slope')
      change({ mode, grade: dir ? bound(d.grade + dir * 0.5, -10, 20) : original.grade });
    else if (mode === 'resistance')
      change({ load: dir ? bound(d.load + dir * 5, 5, 80) : original.load });
    else if (mode === 'hr') change({ bpm: dir ? bound(d.bpm + dir * 5, 90, 180) : original.bpm });
    else if (quick) change({ watts: dir ? bound(d.watts + dir * 5, 20, 2000) : original.watts });
    else update({ bias: dir ? bound(bias + dir * prefs.step, 50, 150) : 100 });
  }
  function unlimited() {
    if (!quick) {
      set((prev) => toggleUnlimited(prev, Date.now()));
      if (selection?.index === i) close();
    }
  }
  function advance() {
    if (!next && d.duration !== null && !extended) {
      if (elapsed) show('finish');
      return;
    }
    close();
    set((prev) => nextSegment(prev, Date.now()));
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (panel || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Escape') {
        close();
        return;
      }
      const el = e.target as HTMLElement | null;
      if (el?.closest('input,textarea,select,[contenteditable=true]')) return;
      const k = e.key.toLowerCase();
      if (k === 'f') toggleFull();
      else if (done) return;
      else if (k === ' ' && !el?.closest('button,a,summary,[role=button]') && !blocked && !e.repeat)
        togglePlay();
      else if (k === 'e' && !e.repeat) change({ mode: mode === 'erg' ? 'slope' : 'erg' });
      else if (k === 'i' && !e.repeat) unlimited();
      else if (k === ']' && !quick && !e.repeat) advance();
      else if (k === '[' && !e.repeat) {
        close();
        set((p) => previousSegment(p, Date.now()));
      } else if (['=', '+', '-', '_', '0'].includes(k))
        adjust(k === '0' ? 0 : k === '-' || k === '_' ? -1 : 1);
      else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const step =
    mode === 'hr'
      ? 'heart rate 5 bpm'
      : mode === 'resistance'
        ? 'resistance 5%'
        : mode === 'slope'
          ? 'slope 0.5%'
          : quick
            ? 'power 5 W'
            : 'intensity ' + prefs.step + '%';
  const value =
    mode === 'hr'
      ? d.bpm + ' bpm'
      : mode === 'slope'
        ? formatGrade(d.grade)
        : mode === 'resistance'
          ? d.load + '%'
          : quick
            ? watts + ' W'
            : bias + '%';
  const controls = (
    <div className="hb-modes">
      {modeKeys.map((m) => (
        <button
          key={m}
          disabled={done || !capable(m)}
          aria-label={modeTitle[m]}
          title={capable(m) ? modeTitle[m] : 'Unsupported by this trainer'}
          aria-pressed={mode === m}
          onClick={() => change({ mode: m })}
        >
          {modes[m]}
        </button>
      ))}
    </div>
  );
  return (
    <section
      className="trainer-cockpit"
      aria-label="Live trainer cockpit"
      data-edit={selection?.expanded}
      data-long={clock.length > 5}
    >
      <LiveMetrics
        props={props}
        mode={mode}
        d={d}
        watts={watts}
        clock={clock}
        title={title}
        extended={extended}
        auto={auto}
        rpm={rpm}
        unlimited={unlimited}
      />{' '}
      <div className="hb-state">
        <span role="status">{status}</span>
        {lost && s.status === 'paused' && (
          <span>Trainer control lost · reclaim control or disconnect to release load</span>
        )}
        {mode === 'hr' && (
          <span>
            {hrReady
              ? 'Adjusting every 20 s · ' + s.hr.delta + ' W'
              : 'Holding power · check HR and pedal'}{' '}
            · 60–350 W
          </span>
        )}
        {watts !== requested && (mode === 'erg' || mode === 'hr') && (
          <span>Trainer limit · requested {requested} W</span>
        )}
        {d.hold && <span>∞ Unlimited · Next to advance</span>}
        {mode === 'resistance' && <span>Manual load · 5–80%</span>}
        {warning && <span role="alert">{warning}</span>}
        <button onClick={() => show('devices')}>
          <Activity />
          {speed != null ? speed.toFixed(1) + ' km/h · ' : ''}Devices
        </button>
        <button
          aria-label="How ERG & Slope work"
          aria-expanded={guide}
          onClick={() => explain(!guide)}
        >
          <Info />
        </button>
      </div>
      {guide && <ErgSlopeExplainer />}
      <div className="hb-tools">
        <div className="hb-progress">
          <strong>Workout profile</strong>
          <span>
            {time(elapsed)} elapsed ·{' '}
            {quick
              ? 'Open ride'
              : progress +
                (remaining ? ' · Open' : ' · ' + time(Math.ceil(total - position)) + ' left')}
          </span>
        </div>
        <div className="hb-layers">
          {(Object.keys(layers) as (keyof Layers)[]).map((k) => (
            <button
              key={k}
              aria-label={layerNames[k]}
              aria-pressed={layers[k]}
              disabled={k === 'ftp' && !ftp}
              onClick={() => setLayers({ ...layers, [k]: !layers[k] })}
            >
              <i style={{ background: layers[k] ? 'var(--hb-' + k + ')' : 'transparent' }} />
              {layerNames[k]}
              {layers[k] && (k === 'heart' ? ' (bpm)' : k === 'cadence' ? ' (rpm)' : '')}
            </button>
          ))}
        </div>
        <div className="hb-tools-icons">
          <button
            aria-label="Undo edit"
            title="Undo edit"
            disabled={!s.undo.length || done}
            onClick={() => restore('undo')}
          >
            <Undo2 />
          </button>
          <button
            aria-label={zoom === null ? 'Zoom interval' : 'Zoom out'}
            onClick={() => focus(zoom === null ? (selection?.index ?? i) : null)}
          >
            {zoom === null ? <ZoomIn /> : <ZoomOut />}
          </button>
          <button
            aria-label="Follow current interval"
            aria-pressed={zoom === 'follow'}
            onClick={() => focus(zoom === 'follow' ? null : 'follow')}
          >
            <Crosshair />
          </button>
          <button aria-label="Full workout" onClick={() => focus(null)}>
            <Scan />
          </button>
          <button aria-label="Interval list" onClick={() => show('list')}>
            <List />
          </button>
        </div>
      </div>
      <RideGraph
        ride={s}
        trace={trace}
        ftp={ftp}
        zones={zones}
        layers={layers}
        selection={selection}
        zoom={zoom}
        select={select}
        preview={(draft) => selection && pick({ ...selection, draft })}
      />
      {selection && blocks[selection.index] ? (
        <Inspector
          key={selection.index}
          s={s}
          selection={selection}
          update={(v) => (v ? pick(v) : close())}
          apply={() => {
            set((prev) => editInterval(prev, selection.index, selection.draft));
            close();
          }}
          jump={() => {
            set((p) => jumpToSegment(p, selection.index, Date.now()));
            close();
          }}
          zoom={() => focus(zoom === selection.index ? null : selection.index)}
          restore={() => restore(selection.index)}
          capable={capable}
        />
      ) : (
        <div className="hb-context">
          <button
            className="hb-current"
            style={{ borderColor: zoneColor(mode === 'erg' ? zone : null) }}
            onClick={() => select(i)}
            title={seg.cue}
          >
            <strong>{title}</strong> · {modes[mode]} · {brief({ ...d, mode }, bias, seg)}
            {seg.notes && ' · ' + seg.notes}
          </button>
          {next && up ? (
            <button className="trainer-up-next" onClick={() => select(i + 1)}>
              <b>▷ Up next</b>
              <strong>{label(next)}</strong> {brief(up, biasAt(s, i + 1), next)} ·{' '}
              {up.duration === null ? 'Lap' : time(up.duration)}
              {up.hold ? ' ∞' : ''}{' '}
              <span>
                {cadenceLabel(up)} · {modes[up.mode]}
              </span>
            </button>
          ) : (
            <span>{quick ? 'Open ride' : 'Final interval'}</span>
          )}
        </div>
      )}
      {countdown && (
        <span className="trainer-countdown" role="status">
          {left}
        </span>
      )}
      {mode === 'resistance' && !done && (
        <div className="hb-presets">
          {[10, 20, 35, 50, 65].map((load) => (
            <button key={load} onClick={() => change({ load })}>
              {load}% load
            </button>
          ))}
        </div>
      )}
      {(mode === 'slope' || (quick && mode === 'erg')) && !done && (
        <div className="hb-presets">
          {mode === 'slope' ? (
            <>
              <button onClick={() => adjust(-2)}>−1%</button>
              {SLOPE_PRESETS.map((p) => (
                <button key={p.label} onClick={() => change({ mode, grade: p.grade })}>
                  {p.label}
                </button>
              ))}
              <button onClick={() => adjust(2)}>+1%</button>
            </>
          ) : (
            <>
              <button onClick={() => adjust(-2)}>−10 W</button>
              <button onClick={() => adjust(2)}>+10 W</button>
            </>
          )}
        </div>
      )}
      <footer className="hb-footer">
        {done ? (
          <>
            <button className="hb-primary" onClick={() => show('summary')}>
              Ride summary
            </button>
            {panel !== 'summary' && <span>{message}</span>}
            <button onClick={() => set(resetSession)}>Ride again</button>
          </>
        ) : (
          <>
            <div className="hb-transport">
              <button
                aria-label="Previous interval"
                onClick={() => {
                  close();
                  set((p) => previousSegment(p, Date.now()));
                }}
              >
                <SkipBack />
              </button>
              <button
                className="hb-primary"
                onClick={togglePlay}
                disabled={blocked && !active}
                aria-label={active ? 'Pause' : s.status === 'paused' ? 'Resume' : 'Start ride'}
              >
                {active ? <Pause /> : <Play />}
                {active
                  ? 'Pause'
                  : s.status === 'paused'
                    ? 'Resume'
                    : connected
                      ? 'Start ride'
                      : 'Start timer'}
              </button>
              {!quick && (
                <button aria-label="Next interval" onClick={advance}>
                  <SkipForward />
                </button>
              )}
            </div>
            {controls}
            <div className="hb-step">
              <button aria-label={'Decrease ' + step} onClick={() => adjust(-1)}>
                <Minus />
              </button>
              <button aria-label="Reset target" title="Reset target" onClick={() => adjust(0)}>
                {value}
              </button>
              <button aria-label={'Increase ' + step} onClick={() => adjust(1)}>
                <Plus />
              </button>
            </div>
            <div className="hb-end">
              <button aria-label="Ride settings" onClick={() => show('settings')}>
                <Settings />
              </button>
              <button
                className="hb-finish"
                aria-label="Finish ride"
                disabled={!elapsed}
                onClick={() => show('finish')}
              >
                <Flag />
                Finish
              </button>
            </div>
          </>
        )}
      </footer>
      {panel && (
        <RideDialogs
          props={props}
          panel={panel}
          show={show}
          rpm={rpm}
          select={select}
          restore={restore}
          close={close}
          extended={extended}
        />
      )}
    </section>
  );
}

function LiveMetrics({
  props,
  mode,
  d,
  watts,
  clock,
  title,
  extended,
  auto,
  rpm,
  unlimited,
}: {
  props: Props;
  mode: RideMode;
  d: IntervalDraft;
  watts: number;
  clock: string;
  title: string;
  extended: boolean;
  auto: boolean;
  rpm: number | null;
  unlimited: () => void;
}) {
  const { s, heart, heartName, zones, heartZones, prefs, freshPower, smoothed, ftp } = props;
  const now = Date.now(),
    quick = s.plan.kind === 'quick',
    done = s.status === 'completed';
  const power =
    freshPower && now - freshPower.at < 5000 ? (prefs.smooth ? smoothed : freshPower.watts) : null;
  const bpm = heart?.bpm ?? null;
  const hrZone = zoneNumber(bpm, heartZones),
    zone = zoneNumber(watts, zones);
  const delta = power === null ? null : power - watts;
  const pZone =
    mode === 'erg' && zone
      ? 'Z' + zone + ' · ' + Math.round((watts * 100) / ftp!) + '% FTP'
      : mode === 'hr'
        ? watts + ' W ERG'
        : mode === 'slope'
          ? 'Virtual grade'
          : mode === 'resistance'
            ? 'Load'
            : modes[mode];

  return (
    <div className="hb-metrics">
      <div>
        <small>
          <Target />
          Target
        </small>
        <strong data-testid="trainer-target-value" data-wide={watts >= 1000 || mode !== 'erg'}>
          {mode === 'slope'
            ? formatGrade(d.grade)
            : mode === 'hr'
              ? d.bpm
              : mode === 'resistance'
                ? d.load
                : watts}
          <em>
            {mode === 'slope' ? '' : mode === 'hr' ? 'bpm' : mode === 'resistance' ? '%' : 'W'}
          </em>
        </strong>
        <span>
          {zone && mode === 'erg' && <i style={{ background: zoneColor(zone) }} />}
          {pZone}
        </span>
      </div>
      <div>
        <small>
          <Zap />
          Power {prefs.smooth ? ' · ' + prefs.smooth + ' s' : ''}
        </small>
        <strong data-testid="trainer-power-value" data-wide={(power ?? 0) >= 1000}>
          {power ?? '—'}
          <em>W</em>
        </strong>
        <span
          className={
            delta !== null && Math.abs(delta) <= Math.max(5, watts * 0.05) ? 'hb-good' : ''
          }
        >
          {delta === null || !['erg', 'hr'].includes(mode)
            ? 'Live power'
            : (delta > 0 ? '+' : '') +
              delta +
              ' W · ' +
              (Math.abs(delta) <= Math.max(5, watts * 0.05)
                ? 'On target'
                : delta > 0
                  ? 'High'
                  : 'Low')}
        </span>
        {delta !== null && mode === 'erg' && (
          <div className="hb-gauge">
            <i style={{ left: bound(50 + (delta * 100) / watts, 0, 100) + '%' }} />
          </div>
        )}
      </div>
      <div className="hb-clock">
        <small>
          <Timer />
          {extended
            ? 'Extra time'
            : d.duration === null
              ? 'Elapsed'
              : d.hold
                ? 'Unlimited'
                : 'Interval left'}
        </small>
        <div>
          <strong data-testid="trainer-timer-value">{clock}</strong>
          {!quick && (
            <button
              aria-label={d.duration === null ? 'End open lap' : 'Unlimited interval'}
              title="Unlimited interval (I)"
              aria-pressed={d.hold}
              disabled={done}
              onClick={unlimited}
            >
              <Unlimited />
            </button>
          )}
        </div>
        <span>
          {title}
          {extended && auto
            ? ' · Auto +' + ((extensionEnd(s) ?? 0) - (d.duration ?? 0)) / 60 + ' min'
            : ''}
        </span>
      </div>
      <div>
        <small>
          <HeartPulse />
          Heart rate
        </small>
        <strong data-testid="trainer-heart-rate">
          {bpm ?? '—'}
          <em>bpm</em>
          {hrZone && <b style={{ borderColor: zoneColor(hrZone) }}>Z{hrZone}</b>}
        </strong>
        <span>
          {mode === 'hr' && bpm
            ? (bpm - d.bpm > 0 ? '+' : '') + (bpm - d.bpm) + ' bpm'
            : heart?.source === 'trainer'
              ? 'Trainer'
              : heart
                ? heartName || 'Sensor'
                : 'No signal'}
        </span>
      </div>
      <div>
        <small>
          <Gauge />
          Cadence
        </small>
        <strong data-testid="trainer-cadence-value">
          {rpm ?? '—'}
          <em>rpm</em>
        </strong>
        <span>
          {d.low && rpm !== null ? (rpm < d.low ? 'Low · ' : rpm > d.high ? 'High · ' : '✓ ') : ''}
          {cadenceLabel(d)}
        </span>
      </div>
    </div>
  );
}
function RideDialogs({
  props,
  panel,
  show,
  rpm,
  select,
  restore,
  close,
  extended,
}: {
  props: Props;
  panel: keyof typeof panels;
  show: (v: keyof typeof panels | null) => void;
  rpm: number | null;
  select: (index: number) => void;
  restore: (which: 'undo' | 'all') => void;
  close: () => void;
  extended: boolean;
}) {
  const {
    s,
    set,
    prefs,
    update,
    preferErg,
    toggleErg,
    toggleMute,
    ftp,
    zones,
    details,
    device,
    connected,
    speed,
    heart,
    heartName,
    demo,
    message,
    saved,
    trace,
    heartZones,
    release,
    lost,
    pairing,
  } = props;
  const bpm = heart?.bpm,
    i = s.segmentIndex,
    blocks = s.plan.segments,
    seg = blocks[i]!,
    next = blocks[i + 1],
    elapsed = s.totalElapsedMs / 1000,
    quick = s.plan.kind === 'quick';
  const capable = (mode: RideMode) => supportsMode(device, mode);
  const planInfo = (
    <div className="hb-details">
      {seg.notes && <p>{seg.notes}</p>}
      <p>{seg.cue}</p>
      {s.plan.notes && <p>{s.plan.notes}</p>}
    </div>
  );

  return (
    <RideSheet
      title={panel === 'summary' && s.endedEarly ? 'Partial ride' : panels[panel]}
      close={() => show(null)}
    >
      {panel === 'list' && (
        <>
          {planInfo}
          {blocks.map((b, j) => {
            const a = settings(s, b);
            return (
              <button
                className="hb-row"
                key={b.id}
                aria-pressed={j === i}
                onClick={() => select(j)}
              >
                <strong>
                  {j + 1}. {label(b)}
                </strong>
                <span>
                  {a.duration === null ? 'Open' : time(a.duration)} · {brief(a, biasAt(s, j), b)} ·{' '}
                  {modes[a.mode]} {a.hold ? '∞' : ''}
                </span>
              </button>
            );
          })}
        </>
      )}
      {panel === 'devices' && (
        <>
          <h3>{device?.name ?? 'No trainer connected'}</h3>
          <p>
            {connected ? 'Connected' : 'Pair with Connect trainer'} · {speed?.toFixed(1) ?? '—'}{' '}
            km/h · {rpm ?? '—'} rpm
          </p>
          <p>
            {heart?.source === 'trainer'
              ? 'Trainer heart rate'
              : heartName || 'Optional heart rate sensor'}{' '}
            · {bpm ?? '—'} bpm
          </p>
          <div className="trainer-header-actions">{pairing}</div>
          <h3>Supported controls</h3>
          <p>
            {device
              ? modeKeys
                  .filter(capable)
                  .map((m) => modes[m])
                  .join(' · ')
              : 'Connect a trainer to check modes.'}
          </p>
          {device && (
            <p>
              Power range {device.powerRange.minWatts}–{device.powerRange.maxWatts} W
            </p>
          )}
          <button onClick={() => show(null)}>Back to ride</button>
        </>
      )}
      {panel === 'settings' && (
        <>
          <h3>Workout intensity · {prefs.bias}%</h3>
          <div>
            <button
              aria-label="Lower intensity"
              onClick={() => update({ bias: bound(prefs.bias - prefs.step, 50, 150) })}
            >
              <Minus />
            </button>{' '}
            <button
              aria-label="Raise intensity"
              onClick={() => update({ bias: bound(prefs.bias + prefs.step, 50, 150) })}
            >
              <Plus />
            </button>
          </div>
          <p>Adjustment increment</p>
          <div>
            {[1, 2, 5, 10].map((n) => (
              <button key={n} aria-pressed={prefs.step === n} onClick={() => update({ step: n })}>
                {n}%
              </button>
            ))}{' '}
            <button onClick={() => update({ bias: 100 })}>Reset to 100%</button>
          </div>
          <h3>Displayed power</h3>
          {[0, 1, 3, 5].map((n) => (
            <button key={n} aria-pressed={prefs.smooth === n} onClick={() => update({ smooth: n })}>
              {n ? n + ' s' : 'Off'}
            </button>
          ))}
          <p>Control and recording use raw readings.</p>
          <h3>Ride behaviour</h3>
          <button
            className="hb-row"
            aria-pressed={prefs.auto}
            onClick={() => update({ auto: !prefs.auto })}
          >
            Extend cool-down while pedalling · 5 min {prefs.auto && <Check />}
          </button>
          <button className="hb-row" aria-pressed={preferErg} onClick={toggleErg}>
            Zwift Cog / ERG-first for ranges {preferErg && <Check />}
          </button>
          <button className="hb-row" aria-pressed={!prefs.muted} onClick={toggleMute}>
            Countdown tones {!prefs.muted && <Check />}
          </button>
          <h3>Session changes</h3>
          <button
            disabled={!s.undo.length}
            onClick={() => {
              restore('undo');
              show(null);
            }}
          >
            Undo edit
          </button>{' '}
          <button
            onClick={() => {
              restore('all');
              show(null);
            }}
          >
            Restore workout
          </button>{' '}
          <button onClick={() => show('reset')}>Reset ride</button>
          <h3>Profile & zones</h3>
          <p>
            {ftp
              ? 'FTP ' + ftp + ' W · ' + zones.join(' / ') + ' W'
              : 'Set FTP to see power zones.'}
          </p>
          <a href="/settings?tab=profile" target="_blank" rel="noreferrer">
            Settings → Profile & zones
          </a>
          <details>
            <summary>Keyboard shortcuts</summary>Space · start or pause
            <br />− / + · adjust target
            <br />0 · reset target
            <br />[ / ] · previous or next
            <br />E · ERG / Slope
            <br />I · unlimited
            <br />F · full screen
          </details>
          {details && (
            <a href={details} target="_blank" rel="noreferrer">
              Open workout details
            </a>
          )}
          {planInfo}
        </>
      )}
      {panel === 'reset' && (
        <>
          <p>Discard the current ride and its temporary changes without saving?</p>
          <button onClick={() => show(null)}>Cancel</button>{' '}
          <button
            onClick={() => {
              set(resetSession);
              close();
              show(null);
            }}
          >
            Discard ride
          </button>
        </>
      )}
      {panel === 'finish' && (
        <>
          <p>
            {time(elapsed)} ridden.{' '}
            {demo
              ? 'Demo rides are not saved.'
              : quick || (extended && !next)
                ? 'Your ride will be saved.'
                : 'Ending early saves a partial workout.'}
          </p>
          <button onClick={() => show(null)}>Keep riding</button>{' '}
          <button
            className="hb-primary"
            onClick={() => {
              set((p) => finishSession(p, Date.now()));
              show(null);
            }}
          >
            Confirm finish
          </button>
        </>
      )}
      {panel === 'summary' && (
        <>
          <p role="status">{message}</p>
          <p>
            {!connected
              ? 'Trainer disconnected'
              : lost
                ? 'Control lost. Reclaim control or disconnect.'
                : release === 'released'
                  ? 'Trainer load released.'
                  : release === 'failed'
                    ? 'Release failed. Close this panel and retry release.'
                    : 'Waiting for load release.'}
          </p>
          {saved && <TrainerMatches from={saved.date} to={saved.date} trainerId={saved.id} />}
          <RideSummary s={s} trace={trace} zones={zones} heartZones={heartZones} />
          <button
            className="hb-primary"
            onClick={() => {
              set(resetSession);
              show(null);
            }}
          >
            New ride
          </button>{' '}
          <button onClick={() => show(null)}>Back to profile</button>
          {details && (
            <p>
              <a href={details}>
                {s.endedEarly ? 'View workout and edit partial reason' : 'View workout'}
              </a>
            </p>
          )}
          <p>
            <a href="/activities">Review activities and watch matches</a>
          </p>
        </>
      )}
    </RideSheet>
  );
}
