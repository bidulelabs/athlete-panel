'use client';

import { meteredRidesForCurve, type PowerProfile } from '@athlete-panel/contracts';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Zap } from 'lucide-react';
import { EmptyState } from '@athlete-panel/ui';
import { predictPower, sustainableWatts } from '../activity-records/public/shared';
import { ChartFigure } from '../charts/public/client';
import {
  builtOnHeadline,
  confidenceWords,
  curveGeometry,
  durationLabel,
  modelFacts,
  modelTerms,
  nearestReading,
  readingText,
  type CurveGeometry,
} from './power-curve';

const plot = { left: 58, right: 18, top: 16, bottom: 28, height: 240, width: 1000 };
const plotWidth = plot.width - plot.left - plot.right;
const plotHeight = plot.height - plot.top - plot.bottom;
const toX = (x: number) => Number((plot.left + x * plotWidth).toFixed(1));
const toY = (y: number) => Number((plot.top + y * plotHeight).toFixed(1));
const path = (points: { x: number; y: number }[]) =>
  points.map((point) => `${toX(point.x)} ${toY(point.y)}`).join(' L ');

function describeCurve(profile: PowerProfile) {
  const read = profile.curve
    .filter((point) => point.durationSeconds >= 60)
    .map((point) => `${Math.round(point.watts)} watts for ${durationLabel(point.durationSeconds)}`)
    .join(', ');
  return `Best average power by duration on a logarithmic axis: ${read}.${
    profile.model
      ? ` ${
          profile.model.source === 'profile-ftp'
            ? `Critical power stood in for by the ${Math.round(profile.model.criticalPowerWatts)} watt FTP in your profile`
            : `Critical power ${Math.round(profile.model.criticalPowerWatts)} watts`
        }. Past ${durationLabel(profile.longestMeasuredSeconds)} the line is the model, not a ride.`
      : ''
  }`;
}

function CurvePlot({
  profile,
  geometry,
  reading,
  onRead,
}: {
  profile: PowerProfile;
  geometry: CurveGeometry;
  reading: number | null;
  onRead: (reading: number | null) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  /**
   * Which point of the curve the pointer is asking about. The screen coordinates are mapped
   * back through the drawing's own matrix rather than through the element's box: the plot is
   * scaled on a desktop and scrolled sideways on a phone, and only the matrix knows both.
   */
  function read(event: PointerEvent<SVGSVGElement>) {
    const element = svg.current;
    const matrix = element?.getScreenCTM();
    if (!element || !matrix) return;
    const point = element.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const { x } = point.matrixTransform(matrix.inverse());
    onRead(nearestReading(geometry, (x - plot.left) / plotWidth));
  }
  const cursor = reading === null ? null : geometry.readings[reading];
  return (
    <svg
      ref={svg}
      className="cycling-power-plot"
      viewBox={`0 0 ${plot.width} ${plot.height}`}
      role="img"
      aria-label={describeCurve(profile)}
      onPointerMove={read}
      onPointerDown={read}
      onPointerLeave={(event) => {
        // A touch pointer leaves the moment the finger lifts, so clearing on every leave
        // would erase the reading the tap just made — and on a phone the tap is the only
        // way to read exact watts. Only a pointer that can hover clears by leaving.
        if (event.pointerType !== 'touch') onRead(null);
      }}
    >
      <g className="cycling-power-grid">
        {geometry.wattLines.map((line) => (
          <g key={line.label}>
            <line x1={plot.left} y1={toY(line.y)} x2={plot.width - plot.right} y2={toY(line.y)} />
            <text x={plot.left - 8} y={toY(line.y) + 3} textAnchor="end">
              {line.label}
            </text>
          </g>
        ))}
      </g>
      {geometry.extrapolated.length > 1 && (
        <rect
          className="cycling-power-beyond"
          x={toX(geometry.extrapolated[0]!.x)}
          y={plot.top}
          width={plot.width - plot.right - toX(geometry.extrapolated[0]!.x)}
          height={plotHeight}
        />
      )}
      {geometry.criticalPowerY !== null && (
        <>
          <line
            className="cycling-power-critical"
            x1={plot.left}
            y1={toY(geometry.criticalPowerY)}
            x2={plot.width - plot.right}
            y2={toY(geometry.criticalPowerY)}
          />
          <text
            className="cycling-power-critical-label"
            x={plot.width - plot.right}
            y={toY(geometry.criticalPowerY) - 6}
            textAnchor="end"
          >
            {profile.model!.source === 'profile-ftp' ? 'Profile FTP' : 'CP'}{' '}
            {Math.round(profile.model!.criticalPowerWatts)} W
          </text>
        </>
      )}
      <path className="cycling-power-measured" d={`M ${path(geometry.measured)}`} />
      {geometry.extrapolated.length > 1 && (
        <path className="cycling-power-extrapolated" d={`M ${path(geometry.extrapolated)}`} />
      )}
      <g className="cycling-power-ticks">
        {geometry.ticks.map((tick) => (
          <text key={tick.label} x={toX(tick.x)} y={plot.height - 8} textAnchor="middle">
            {tick.label}
          </text>
        ))}
      </g>
      {cursor && (
        <g className="cycling-power-cursor" data-basis={cursor.basis}>
          <line
            x1={toX(cursor.x)}
            y1={plot.top}
            x2={toX(cursor.x)}
            y2={plot.height - plot.bottom}
          />
          <circle cx={toX(cursor.x)} cy={toY(cursor.y)} r={4.5} />
          <text
            x={toX(cursor.x) + (cursor.x > 0.78 ? -10 : 10)}
            y={Math.max(plot.top + 12, toY(cursor.y) - 12)}
            textAnchor={cursor.x > 0.78 ? 'end' : 'start'}
          >
            {`${Math.round(cursor.watts)} W · ${durationLabel(cursor.seconds)}`}
          </text>
        </g>
      )}
    </svg>
  );
}

function BuiltOn({ profile }: { profile: PowerProfile }) {
  return (
    <div className="cycling-power-built-on">
      <div>
        <strong>{profile.rideCount}</strong>
        <span>cycling rides analysed</span>
      </div>
      <div>
        <strong>{profile.meteredRideCount}</strong>
        <span>with a power meter</span>
      </div>
      <div data-confidence={profile.confidence}>
        <strong>{confidenceWords[profile.confidence]}</strong>
        <span>confidence in the curve</span>
      </div>
    </div>
  );
}

function ModelPanel({ profile }: { profile: PowerProfile }) {
  const model = profile.model!;
  const terms = modelTerms(model);
  return (
    <section className="cycling-power-panel" aria-labelledby="power-model-title">
      <h3 id="power-model-title">
        {model.source === 'profile-ftp' ? 'Your model, from your profile FTP' : 'Your model'}
      </h3>
      {/*
        Each figure says what it means where it stands. "Work capacity above it" is not a
        term an athlete arrives already knowing, and a number nobody can read is not a
        figure: it is decoration.
      */}
      <div className="cycling-power-figures">
        {[terms.criticalPower, terms.workCapacity].map((term) => (
          <div key={term.label}>
            <span>{term.label}</span>
            <strong>{term.value}</strong>
            <p>{term.meaning}</p>
          </div>
        ))}
      </div>
      <div className="cycling-power-facts">
        {modelFacts(profile).map((fact) => (
          <p key={fact}>{fact}</p>
        ))}
      </div>
      {profile.reasons.length > 0 && (
        // A model can exist and still carry a reason: where the fit was refused, these two
        // numbers lean on the typed FTP. Showing the reason only in the empty state would
        // leave the page at its most confident exactly where it is least measured.
        <ul className="cycling-power-reasons">
          {profile.reasons.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <ul className="cycling-power-explanations">
        {profile.explanations.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}

export function PowerCurveFigure({
  profile,
  loading,
  recordingHint,
}: {
  profile: PowerProfile | null;
  loading: boolean;
  /** Which sources this instance records power with; the page reads it, not the server. */
  recordingHint?: string;
}) {
  const [reading, setReading] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  /**
   * A reading belongs to the curve it was taken from. A touch reading outlives the finger
   * that made it, so without this the index would survive a change of period and point at
   * a different duration on the next curve.
   */
  const period = profile ? `${profile.from}:${profile.to}` : null;
  const [readFrom, setReadFrom] = useState(period);
  if (period !== readFrom) {
    setReadFrom(period);
    setReading(null);
  }
  if (!profile || !profile.model)
    return (
      <EmptyState icon={<Zap size={25} />} title="No power curve for this period yet">
        {/*
          The reasons say what is missing; the hint says what to do about it, and only it
          knows which recording sources this instance actually has. A rider sent to a plugin
          that is absent or switched off is sent nowhere.
        */}
        {[
          profile?.reasons.join(' ') ??
            `A curve needs at least ${meteredRidesForCurve} cycling rides recorded with power.`,
          profile?.meteredRideCount === 0 ? recordingHint : null,
        ]
          .filter(Boolean)
          .join(' ')}
      </EmptyState>
    );
  const geometry = curveGeometry(profile, (seconds) => sustainableWatts(profile.model!, seconds));
  const at = reading === null ? null : (geometry?.readings[reading] ?? null);
  /**
   * The arrow keys walk the same points the pointer picks, so the exact watts at a duration
   * are reachable without a pointer at all. The plot's scroller already takes focus for
   * sideways scrolling on a phone; the keys read the curve from there.
   */
  function step(event: KeyboardEvent<HTMLDivElement>) {
    if (!geometry) return;
    const last = geometry.readings.length - 1;
    const moves: Record<string, number> = {
      ArrowRight: (reading ?? -1) + 1,
      ArrowLeft: (reading ?? last + 1) - 1,
      Home: 0,
      End: last,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const index = Math.min(last, Math.max(0, next));
    setReading(index);
    reveal(index);
  }
  /**
   * The plot is wider than a phone and scrolls sideways, so a point the keys land on can sit
   * outside the window. Bring it back into view, the way focus does for a control.
   */
  function reveal(index: number) {
    const box = scroller.current;
    if (!box || !geometry || box.scrollWidth <= box.clientWidth) return;
    const at = (toX(geometry.readings[index]!.x) / plot.width) * box.scrollWidth;
    const margin = 48;
    if (at >= box.scrollLeft + margin && at <= box.scrollLeft + box.clientWidth - margin) return;
    box.scrollTo({ left: Math.max(0, at - box.clientWidth / 2) });
  }
  return (
    <div className="cycling-power">
      <BuiltOn profile={profile} />
      <ChartFigure
        title="Mean-maximal curve"
        description={
          <>
            <span className="charts-answer">{builtOnHeadline(profile)}</span>
            <span className="charts-note">
              The best average power you held over each duration, on a logarithmic duration axis.
              Past the longest effort in the table the line is the model, drawn dashed.
            </span>
          </>
        }
        legend={[
          { label: 'Measured, your best efforts', keyClass: 'cycling-power-key-measured' },
          { label: 'Extrapolated by the model', keyClass: 'cycling-power-key-extrapolated' },
          {
            // The drawn line names itself 'Profile FTP' when no fit was possible, so the key
            // has to say the same thing: one reference line cannot be two different terms.
            label: profile.model.source === 'profile-ftp' ? 'Profile FTP' : 'Critical power',
            keyClass: 'cycling-power-key-critical',
          },
        ]}
        loading={loading}
        chart={
          geometry ? (
            // A phone keeps the plot at its drawn height and scrolls it sideways: scaling
            // a 1000-by-240 drawing into a 350-pixel column would leave the labels at four
            // pixels and the curve under one pixel thick.
            <div
              ref={scroller}
              className="cycling-power-scroll"
              tabIndex={0}
              role="group"
              aria-label="Power curve plot, scrollable sideways"
              onKeyDown={step}
              onBlur={() => setReading(null)}
            >
              <CurvePlot
                profile={profile}
                geometry={geometry}
                reading={reading}
                onRead={setReading}
              />
            </div>
          ) : (
            <div className="charts-plot" />
          )
        }
      />
      {/*
        The exact watts at a duration, which the drawing alone cannot give: the curve is read
        where the pointer or the arrow keys rest on it. This line replaces the values table —
        it answers the same question at every duration drawn, not at seven presets.
      */}
      <p className="cycling-power-readout" aria-live="polite" data-reading={at ? 'yes' : 'no'}>
        {at
          ? readingText(at, predictPower(profile, at.seconds))
          : 'Point at the curve, or focus it and use the arrow keys, for the watts at a duration.'}
      </p>
      <p className="charts-note">
        Built on cycling rides between {profile.from} and {profile.to}. Change the period above to
        read another stretch of your history.
      </p>
      <ModelPanel profile={profile} />
    </div>
  );
}
