'use client';

import { Info, Lock, TrendingUp } from 'lucide-react';
import { plannedCursorSeconds, type TrainerSessionState } from './engine';
import {
  planPeakWatts,
  type TrainerPlan,
  type TrainerSegment,
  type TrainerTargetCommand,
} from './timeline';

export const SLOPE_PRESETS = [
  { label: 'Easy 0%', grade: 0 },
  { label: 'Flat +1.5%', grade: 1.5 },
  { label: 'Tempo +3.5%', grade: 3.5 },
  { label: 'Climb +6%', grade: 6 },
] as const;

export function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatGrade(gradePercent: number): string {
  const fixed = gradePercent.toFixed(1);
  return gradePercent > 0 ? `+${fixed}%` : `${fixed}%`;
}

export function gradeFeelLabel(gradePercent: number): string {
  if (gradePercent <= -1) return 'Slight descent';
  if (gradePercent < 0.3) return 'Flat road';
  if (gradePercent <= 1.2) return 'Flat / gentle false flat';
  if (gradePercent <= 3.0) return 'Rolling climb';
  if (gradePercent <= 6.0) return 'Steady climb';
  return 'Steep climb';
}

export function InclineGraphic({ gradePercent }: { gradePercent: number }) {
  const clamped = Math.max(-8, Math.min(12, gradePercent));
  const angle = -clamped * 2.4;
  const w = 56;
  const h = 28;
  const y1 = h * 0.72 + Math.sin((clamped * Math.PI) / 180) * 14;
  const y2 = h * 0.72 - Math.sin((clamped * Math.PI) / 180) * 32;
  const midY = (y1 + y2) / 2 - 6;

  return (
    <svg
      className="trainer-incline-svg"
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
    >
      <line
        x1={2}
        y1={h - 4}
        x2={w - 2}
        y2={h - 4}
        stroke="var(--line)"
        strokeWidth={1.5}
        strokeDasharray="3 2"
      />
      <polygon
        points={`2,${h - 4} 2,${y1.toFixed(1)} ${w - 2},${y2.toFixed(1)} ${w - 2},${h - 4}`}
        fill="var(--trainer-slope-soft)"
      />
      <line
        x1={2}
        y1={y1.toFixed(1)}
        x2={w - 2}
        y2={y2.toFixed(1)}
        stroke="var(--trainer-slope-ink)"
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      <g
        transform={`translate(${(w * 0.48).toFixed(1)}, ${midY.toFixed(1)}) rotate(${angle.toFixed(1)})`}
      >
        <circle
          cx={-5}
          cy={3}
          r={3}
          fill="none"
          stroke="var(--trainer-slope-ink)"
          strokeWidth={1.6}
        />
        <circle
          cx={5}
          cy={3}
          r={3}
          fill="none"
          stroke="var(--trainer-slope-ink)"
          strokeWidth={1.6}
        />
        <path
          d="M-5 3 L0 -2 L5 3 M0 -2 L-2 -5"
          fill="none"
          stroke="var(--trainer-slope-ink)"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

export function ErgSlopeExplainer() {
  return (
    <div className="trainer-explainer" role="region" aria-label="How ERG and Slope modes work">
      <div className="trainer-explainer-col">
        <div className="trainer-explainer-title" data-mode="erg">
          <Lock size={14} />
          ERG mode (Recommended · Zwift Cog friendly)
        </div>
        <p>
          The trainer adjusts resistance automatically to hold exact target watts regardless of gear
          or cadence. Ideal for a single-speed Zwift Cog and structured intervals — keep one quiet
          chainline and never shift.
        </p>
      </div>
      <div className="trainer-explainer-col">
        <div className="trainer-explainer-title" data-mode="slope">
          <TrendingUp size={14} />
          Slope mode (Virtual Road Grade)
        </div>
        <p>
          Simulates an outdoor road gradient (0% flat, +1.5% false flat, +6% climb). On a cassette,
          shift gears like outdoors; on a Zwift Cog, tap the on-screen grade presets or ±0.5% / ±1%
          buttons as virtual resistance.
        </p>
      </div>
    </div>
  );
}

export function ResistanceModeCard({
  activeMode,
  ergAvailable,
  ergUnavailableReason,
  status,
  slopePercent,
  preferErgForBands,
  riderHint,
  showExplainer,
  onSelectMode,
  onToggleErgPref,
  onToggleExplainer,
}: {
  activeMode: 'erg' | 'slope';
  ergAvailable: boolean;
  ergUnavailableReason?: string;
  status: TrainerSessionState['status'];
  slopePercent: number;
  preferErgForBands: boolean;
  riderHint: string;
  showExplainer: boolean;
  onSelectMode: (mode: 'erg' | 'slope') => void;
  onToggleErgPref: () => void;
  onToggleExplainer: () => void;
}) {
  const isErg = activeMode === 'erg';
  return (
    <section className="trainer-mode-card" data-mode={activeMode} aria-label="Resistance mode">
      <div className="trainer-mode-head">
        <span className="trainer-mode-label">Resistance mode</span>
        <div className="trainer-mode-tools">
          <button
            type="button"
            className="trainer-pref-pill"
            data-active={preferErgForBands}
            aria-pressed={preferErgForBands}
            onClick={onToggleErgPref}
          >
            <span className="trainer-pref-dot" aria-hidden="true" />
            Zwift Cog / ERG-first: {preferErgForBands ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            className="trainer-explainer-trigger"
            aria-expanded={showExplainer}
            onClick={onToggleExplainer}
          >
            <Info size={14} />
            How ERG &amp; Slope work
          </button>
        </div>
      </div>

      <div className="trainer-mode-grid" role="group" aria-label="Choose resistance mode">
        <button
          type="button"
          className="trainer-mode-btn"
          data-kind="erg"
          data-selected={isErg}
          aria-pressed={isErg}
          disabled={!ergAvailable}
          onClick={() => onSelectMode('erg')}
        >
          <span className="trainer-mode-btn-title">
            <Lock size={15} />
            <span>ERG · Auto-Watts</span>
            {ergAvailable && <span className="trainer-default-tag">Default</span>}
          </span>
          <span className="trainer-mode-btn-sub">
            {ergAvailable
              ? 'Trainer holds watts · no shifting needed'
              : (ergUnavailableReason ?? 'No watt target on this free-ride step')}
          </span>
        </button>

        <button
          type="button"
          className="trainer-mode-btn"
          data-kind="slope"
          data-selected={!isErg}
          aria-pressed={!isErg}
          onClick={() => onSelectMode('slope')}
        >
          <span className="trainer-mode-btn-title">
            <TrendingUp size={15} />
            <span>Slope · Virtual Grade</span>
          </span>
          <span className="trainer-mode-btn-sub">Manual resistance · gears or grade steps</span>
        </button>
      </div>

      <div className="trainer-mode-hint-row">
        <p className="trainer-mode-hint">
          <span
            className="trainer-mode-hint-dot"
            data-state={status === 'paused' ? 'paused' : activeMode}
            aria-hidden="true"
          />
          <span>{riderHint}</span>
        </p>
        {!isErg && <InclineGraphic gradePercent={slopePercent} />}
      </div>

      {showExplainer && <ErgSlopeExplainer />}
    </section>
  );
}

export type LoadReleaseState = 'idle' | 'releasing' | 'released' | 'failed';

export function PowerTargetGauge({
  status,
  connected,
  controlLost,
  loadReleaseState,
  command,
  segment,
  biasPercent,
  livePower,
}: {
  status: TrainerSessionState['status'];
  connected: boolean;
  controlLost: boolean;
  loadReleaseState: LoadReleaseState;
  command: TrainerTargetCommand | null;
  segment: TrainerSegment | null;
  biasPercent: number;
  livePower: number | null;
}) {
  if (status === 'waitingForPower') {
    return (
      <div className="trainer-gauge-meta" role="status">
        <strong>Pedal to start the timer</strong>
        <span>Waiting for power above 0 W</span>
      </div>
    );
  }
  if (status === 'paused') {
    const note = !connected
      ? 'Session paused · connect a trainer to control resistance'
      : controlLost
        ? 'Trainer control lost · reclaim control or disconnect to release load'
        : loadReleaseState === 'released'
          ? 'Flywheel load released · coasting freely at 0.0% grade'
          : loadReleaseState === 'releasing'
            ? 'Releasing flywheel load…'
            : loadReleaseState === 'failed'
              ? 'Trainer did not confirm load release · resistance may still be held'
              : 'Load release not confirmed · disconnect if resistance is still held';
    return <div className="trainer-gauge-note">{note}</div>;
  }
  if (!command) return null;

  const scale = biasPercent / 100;
  const band =
    segment?.effort.kind === 'band'
      ? {
          min: Math.max(1, Math.round(segment.effort.minWatts * scale)),
          max: Math.max(1, Math.round(segment.effort.maxWatts * scale)),
        }
      : null;

  if (command.mode === 'erg' && band) {
    const span = Math.max(10, band.max - band.min);
    const lowBound = band.min - span * 0.5;
    const highBound = band.max + span * 0.5;
    const targetPct = Math.max(
      4,
      Math.min(96, ((command.watts - lowBound) / (highBound - lowBound)) * 100),
    );
    const powerPct =
      livePower !== null
        ? Math.max(4, Math.min(96, ((livePower - lowBound) / (highBound - lowBound)) * 100))
        : null;
    const diff = livePower !== null ? livePower - command.watts : null;
    const inZone = diff !== null && Math.abs(diff) <= 8;

    return (
      <div className="trainer-gauge" aria-label="Power versus ERG midpoint target">
        <div className="trainer-gauge-meta">
          <span>
            ERG locked at <strong className="trainer-ink-erg">{command.watts} W</strong> inside{' '}
            <strong>
              {band.min}–{band.max} W
            </strong>{' '}
            band
          </span>
          <span className="trainer-gauge-delta" data-state={inZone ? 'ok' : 'erg'}>
            {diff === null
              ? 'Waiting for power'
              : diff === 0
                ? 'On target'
                : `${diff > 0 ? `+${diff}` : diff} W${inZone ? ' · On target' : ''}`}
          </span>
        </div>
        <div className="trainer-gauge-track">
          <div className="trainer-gauge-zone" data-mode="erg" />
          <div className="trainer-gauge-target-tick" style={{ left: `${targetPct.toFixed(1)}%` }} />
          {powerPct !== null && (
            <div className="trainer-gauge-dot" style={{ left: `${powerPct.toFixed(1)}%` }} />
          )}
        </div>
      </div>
    );
  }

  if (command.mode === 'erg') {
    const diff = livePower !== null ? livePower - command.watts : null;
    const powerPct =
      diff !== null
        ? Math.max(4, Math.min(96, 50 + (diff / Math.max(40, command.watts * 0.35)) * 45))
        : null;
    const inZone = diff !== null && Math.abs(diff) <= 8;

    return (
      <div className="trainer-gauge" aria-label="Power versus ERG target">
        <div className="trainer-gauge-meta">
          <span>
            Power vs. ERG target (<strong className="trainer-ink-erg">{command.watts} W</strong>)
          </span>
          <span className="trainer-gauge-delta" data-state={inZone ? 'ok' : 'erg'}>
            {diff === null
              ? 'Waiting for power'
              : diff === 0
                ? 'On target'
                : `${diff > 0 ? `+${diff}` : diff} W${inZone ? ' · On target' : ''}`}
          </span>
        </div>
        <div className="trainer-gauge-track">
          <div className="trainer-gauge-sweetspot" />
          <div className="trainer-gauge-target-tick" style={{ left: '50%' }} />
          {powerPct !== null && (
            <div className="trainer-gauge-dot" style={{ left: `${powerPct.toFixed(1)}%` }} />
          )}
        </div>
      </div>
    );
  }

  if (band) {
    const span = Math.max(10, band.max - band.min);
    const lowBound = band.min - span * 0.5;
    const highBound = band.max + span * 0.5;
    const powerPct =
      livePower !== null
        ? Math.max(4, Math.min(96, ((livePower - lowBound) / (highBound - lowBound)) * 100))
        : null;
    const inRange = livePower !== null && livePower >= band.min && livePower <= band.max;
    const statusText =
      livePower === null
        ? 'Pedal to see zone position'
        : inRange
          ? 'In target range'
          : livePower < band.min
            ? 'Pedal harder or raise grade'
            : 'Ease off or lower grade';

    return (
      <div className="trainer-gauge" aria-label="Power versus prescribed watt range">
        <div className="trainer-gauge-meta">
          <span>
            Target zone:{' '}
            <strong>
              {band.min}–{band.max} W
            </strong>
          </span>
          <span className="trainer-gauge-delta" data-state={inRange ? 'ok' : 'slope'}>
            {statusText}
          </span>
        </div>
        <div className="trainer-gauge-track">
          <div className="trainer-gauge-zone" data-mode="slope" />
          {powerPct !== null && (
            <div className="trainer-gauge-dot" style={{ left: `${powerPct.toFixed(1)}%` }} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="trainer-gauge-meta">
      <span>
        Road feel:{' '}
        <strong className="trainer-ink-slope">{gradeFeelLabel(command.gradePercent)}</strong>
      </span>
      <span>Shift gears or tap grade presets below</span>
    </div>
  );
}

/**
 * Grounded workout power profile SVG with Y-axis watt ticks, grounded watt-range columns,
 * ERG midpoint lock line, live cursor, and native <title> hover tooltips.
 */
export function WorkoutProfileChart({
  plan,
  session,
  onSelectSegment,
}: {
  plan: TrainerPlan;
  session: TrainerSessionState;
  onSelectSegment: (index: number) => void;
}) {
  const timedSegments = plan.segments
    .map((segment, index) => ({ segment, index }))
    .filter(({ segment }) => segment.durationSeconds !== null);
  if (plan.timedTotalSeconds <= 0 || timedSegments.length === 0) return null;

  const peak = Math.max(120, Math.ceil(planPeakWatts(plan, session.biasPercent) / 50) * 50);
  const scale = session.biasPercent / 100;
  const topY = 8;
  const baseY = 116;
  const yForW = (watts: number) =>
    baseY - (Math.min(peak, Math.max(0, watts)) / peak) * (baseY - topY);
  const cursorX = (plannedCursorSeconds(session) / plan.timedTotalSeconds) * 1000;

  const stepSize = peak > 400 ? 200 : 100;
  const ticks: number[] = [0];
  for (let w = stepSize; w <= peak; w += stepSize) ticks.push(w);

  return (
    <div className="trainer-profile-wrap">
      <div className="trainer-profile-yaxis" aria-hidden="true">
        {ticks.map((watts) => (
          <span
            key={watts}
            className="trainer-axis-label"
            style={{ top: `${(yForW(watts) / 124) * 100}%` }}
          >
            {watts}W
          </span>
        ))}
      </div>
      <svg
        className="trainer-profile-svg"
        viewBox="0 0 1000 124"
        preserveAspectRatio="none"
        role="img"
        aria-label="Structured workout power profile"
      >
        {ticks.map((watts) => {
          const y = yForW(watts);
          return (
            <line
              key={watts}
              className="trainer-grid-line"
              x1={0}
              y1={y}
              x2={1000}
              y2={y}
              strokeDasharray={watts === 0 ? undefined : '3 3'}
            />
          );
        })}

        {timedSegments.map(({ segment, index }) => {
          const start = segment.startSeconds;
          const duration = segment.durationSeconds ?? 0;
          const x1 = (start / plan.timedTotalSeconds) * 1000;
          const x2 = ((start + duration) / plan.timedTotalSeconds) * 1000;
          const width = Math.max(1, x2 - x1);
          const active = index === session.segmentIndex;
          const effort = segment.effort;
          const timeRange = `${formatClock(start)}–${formatClock(start + duration)}`;

          if (effort.kind === 'band') {
            const yTop = yForW(effort.maxWatts * scale);
            const yBot = yForW(effort.minWatts * scale);
            const yMid = yForW(effort.midpointWatts * scale);
            const lockedErg = session.bandUseErg && !(active && session.bailoutToSlope);
            const modeName = lockedErg
              ? `ERG midpoint ${Math.round(effort.midpointWatts * scale)} W`
              : 'Slope / Virtual Grade';
            return (
              <g
                key={segment.id}
                className="trainer-seg-group"
                onClick={() => onSelectSegment(index)}
              >
                <title>{`${segment.stepLabel} · ${effort.label} (${timeRange}) — ${modeName}`}</title>
                {/* Grounded faint column down to baseline so watt ranges never float weirdly */}
                <rect
                  className="trainer-seg-band-base"
                  data-mode={lockedErg ? 'erg' : 'slope'}
                  data-active={active}
                  x={x1}
                  y={yBot}
                  width={width}
                  height={Math.max(1, baseY - yBot)}
                />
                <rect
                  className="trainer-seg-band"
                  data-mode={lockedErg ? 'erg' : 'slope'}
                  data-active={active}
                  x={x1}
                  y={yTop}
                  width={width}
                  height={Math.max(4, yBot - yTop)}
                />
                <line
                  className="trainer-seg-band-mid"
                  data-mode={lockedErg ? 'erg' : 'slope'}
                  x1={x1}
                  y1={yMid}
                  x2={x2}
                  y2={yMid}
                />
              </g>
            );
          }

          if (effort.kind === 'free') {
            const top = yForW(peak * 0.35);
            return (
              <g
                key={segment.id}
                className="trainer-seg-group"
                onClick={() => onSelectSegment(index)}
              >
                <title>{`${segment.stepLabel} · ${effort.label} (${timeRange}) — Slope / Free-ride`}</title>
                <polygon
                  className="trainer-seg-free"
                  data-active={active}
                  points={`${x1},${top} ${x2},${top} ${x2},${baseY} ${x1},${baseY}`}
                />
              </g>
            );
          }

          const yStart = yForW(effort.fromWatts * scale);
          const yEnd = yForW(effort.toWatts * scale);
          const isBailed = active && session.bailoutToSlope;
          return (
            <g
              key={segment.id}
              className="trainer-seg-group"
              onClick={() => onSelectSegment(index)}
            >
              <title>{`${segment.stepLabel} · ${effort.label} (${timeRange}) — ${isBailed ? 'Slope bailout' : 'ERG controlled'}`}</title>
              <polygon
                className="trainer-seg-block"
                data-mode={isBailed ? 'slope' : 'erg'}
                data-active={active}
                points={`${x1},${yStart} ${x2},${yEnd} ${x2},${baseY} ${x1},${baseY}`}
              />
            </g>
          );
        })}

        <line className="trainer-cursor" x1={cursorX} y1={2} x2={cursorX} y2={baseY + 4} />
      </svg>
    </div>
  );
}
