'use client';
import { useMemo, useState } from 'react';
import {
  Button,
  ErrorMessage,
  Modal,
  type ExtensionSelection,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { analyzeWorkout, isCyclingWorkout, serializeRide, type Ride } from './convert';
import { downloadZwo } from './download';
import './ride.css';

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
function RidePreview({ ride, onClose }: { ride: Ride; onClose: () => void }) {
  const peak = Math.max(...ride.segments.map((s) => Math.max(s.effort.from, s.effort.to)));
  const y = (ratio: number) => 94 - (ratio / peak) * 86;
  return (
    <Modal open onClose={onClose} title="Ride preview" description={ride.title} wide>
      <div className="dialog-body zwo-preview">
        <p>
          <strong>{clock(ride.total)} total</strong> · {ride.segments.length} segments
        </p>
        <svg
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          aria-label="Power over elapsed time"
          role="img"
        >
          {ride.segments.map(({ start, duration, effort }) => {
            const x = (start / ride.total) * 1000,
              end = ((start + duration) / ride.total) * 1000;
            const band = effort.kind === 'band';
            const bottom = band ? Math.max(y(effort.from), y(effort.to) + 2) : 95;
            return (
              <polygon
                key={start}
                className={band ? 'zwo-band' : 'zwo-block'}
                points={`${x},${band ? y(effort.to) : y(effort.from)} ${end},${y(effort.to)} ${end},${bottom} ${x},${bottom}`}
              />
            );
          })}
        </svg>
        <ol aria-label="Ride segments" tabIndex={0}>
          {ride.segments.map((s) => (
            <li key={s.start}>
              <strong>
                {clock(s.start)}–{clock(s.start + s.duration)}
              </strong>{' '}
              ·{' '}
              {s.effort.kind === 'band'
                ? 'Free ride · '
                : s.effort.kind === 'ramp'
                  ? 'Ramp · '
                  : ''}
              {s.effort.label}
              <div>{s.cue}</div>
            </li>
          ))}
        </ol>
      </div>
    </Modal>
  );
}

export default function CyclingExport({
  data,
  selection,
}: PluginPageProps & { selection?: ExtensionSelection }) {
  const workout =
    selection?.kind === 'workout' ? data.workouts.find((w) => w.id === selection.id) : undefined;
  const ftp = data.profile?.ftpWatts;
  const analysis = useMemo(
    () => (workout && isCyclingWorkout(workout) ? analyzeWorkout(workout, ftp) : null),
    [workout, ftp],
  );
  const [preview, setPreview] = useState(false);
  const [failed, setFailed] = useState<Ride | null>(null);
  if (!analysis) return null;
  if (!analysis.ok)
    return (
      <div className="zwo-help">
        {analysis.issues.map((issue) => (
          <p key={issue.path}>
            {issue.message} {issue.link && <a href={issue.link.href}>{issue.link.label}</a>}
          </p>
        ))}
      </div>
    );
  const { ride } = analysis;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="button"
        onClick={() => {
          try {
            downloadZwo(serializeRide(ride));
            setFailed(null);
          } catch {
            setFailed(ride);
          }
        }}
      >
        Download ZWO
      </Button>
      <Button type="button" variant="outline" className="button" onClick={() => setPreview(true)}>
        Preview ride
      </Button>
      <div className="zwo-help">
        <p>
          {ride.usesWatts
            ? `Your saved FTP is ${ftp} W. Zwift uses its own FTP to set the watts for fixed efforts.`
            : 'Zwift uses its own FTP for percentage targets.'}
        </p>
        {ride.segments.some((s) => s.effort.kind === 'band') && (
          <p>
            For watt ranges, you control your effort during a free ride. The cue shows the
            prescribed range.
          </p>
        )}
        <ErrorMessage
          error={
            failed === ride
              ? 'The browser could not start the download. Try downloading again.'
              : null
          }
        />
      </div>
      {preview && <RidePreview ride={ride} onClose={() => setPreview(false)} />}
    </>
  );
}

export const contributions = { 'zwo-download': CyclingExport };
