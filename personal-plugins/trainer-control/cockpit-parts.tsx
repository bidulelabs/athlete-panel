'use client';
import { Lock, TrendingUp } from 'lucide-react';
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

export type LoadReleaseState = 'idle' | 'releasing' | 'released' | 'failed';
