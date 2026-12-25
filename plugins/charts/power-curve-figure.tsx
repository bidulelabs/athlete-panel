'use client';

import {
  meteredRidesForCurve,
  type ChartsSummary,
  type PowerPrediction,
  type PowerProfile,
} from '@athlete-panel/contracts';
import { useState } from 'react';
import { Zap } from 'lucide-react';
import { EmptyState } from '@athlete-panel/ui';
import { predictPower, sustainableWatts } from '../activity-records/public/shared';
import { ChartFigure } from './chart-figure';
import {
  builtOnHeadline,
  confidenceWords,
  curveGeometry,
  durationLabel,
  modelFacts,
  predictionDurationsSeconds,
  predictionRow,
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

function CurvePlot({ profile, geometry }: { profile: PowerProfile; geometry: CurveGeometry }) {
  return (
    <svg
      className="charts-power-plot"
      viewBox={`0 0 ${plot.width} ${plot.height}`}
      role="img"
      aria-label={describeCurve(profile)}
    >
      <g className="charts-power-grid">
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
          className="charts-power-beyond"
          x={toX(geometry.extrapolated[0]!.x)}
          y={plot.top}
          width={plot.width - plot.right - toX(geometry.extrapolated[0]!.x)}
          height={plotHeight}
        />
      )}
      {geometry.criticalPowerY !== null && (
        <>
          <line
            className="charts-power-critical"
            x1={plot.left}
            y1={toY(geometry.criticalPowerY)}
            x2={plot.width - plot.right}
            y2={toY(geometry.criticalPowerY)}
          />
          <text
            className="charts-power-critical-label"
            x={plot.width - plot.right}
            y={toY(geometry.criticalPowerY) - 6}
            textAnchor="end"
          >
            {profile.model!.source === 'profile-ftp' ? 'Profile FTP' : 'CP'}{' '}
            {Math.round(profile.model!.criticalPowerWatts)} W
          </text>
        </>
      )}
      <path className="charts-power-measured" d={`M ${path(geometry.measured)}`} />
      {geometry.extrapolated.length > 1 && (
        <path className="charts-power-extrapolated" d={`M ${path(geometry.extrapolated)}`} />
      )}
      <g className="charts-power-ticks">
        {geometry.ticks.map((tick) => (
          <text key={tick.label} x={toX(tick.x)} y={plot.height - 8} textAnchor="middle">
            {tick.label}
          </text>
        ))}
      </g>
    </svg>
  );
}

function BuiltOn({ profile }: { profile: PowerProfile }) {
  return (
    <div className="charts-power-built-on">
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

function PredictionPanel({
  profile,
  prediction,
  selected,
  onSelect,
}: {
  profile: PowerProfile;
  prediction: PowerPrediction;
  selected: number;
  onSelect: (seconds: number) => void;
}) {
  return (
    <section className="charts-power-panel" aria-labelledby="power-prediction-title">
      <h3 id="power-prediction-title">How long at how many watts?</h3>
      <p className="charts-note">Pick a duration.</p>
      <div className="charts-power-pills" role="group" aria-label="Duration">
        {predictionDurationsSeconds.map((seconds) => (
          <button
            key={seconds}
            type="button"
            aria-pressed={seconds === selected}
            onClick={() => onSelect(seconds)}
          >
            {durationLabel(seconds)}
          </button>
        ))}
      </div>
      <p className="charts-power-answer">
        <strong>{Math.round(prediction.watts)}</strong> <span>W</span>
        <span className="charts-power-span">
          between {Math.round(prediction.lowWatts)} and {Math.round(prediction.highWatts)} W
        </span>
      </p>
      <p className="charts-power-basis" data-basis={prediction.basis}>
        <span className="charts-power-badge">
          {prediction.basis === 'measured' ? 'Measured' : 'Extrapolated'}
        </span>
        {prediction.note}
      </p>
      <p className="charts-note charts-power-honesty">
        This is a planning range, not a calibrated confidence interval. On a duration you have
        already covered the answer is read from your own rides and the range tightens.
      </p>
      <p className="charts-note">
        Built on cycling rides between {profile.from} and {profile.to}. Change the period above to
        read another stretch of your history.
      </p>
    </section>
  );
}

function ModelPanel({ profile }: { profile: PowerProfile }) {
  const model = profile.model!;
  return (
    <section className="charts-power-panel" aria-labelledby="power-model-title">
      <h3 id="power-model-title">
        {model.source === 'profile-ftp' ? 'Your model, from your profile FTP' : 'Your model'}
      </h3>
      <div className="charts-power-figures">
        <div>
          <span>Critical power</span>
          <strong>{Math.round(model.criticalPowerWatts)} W</strong>
        </div>
        <div>
          <span>Work capacity above it</span>
          <strong>{(model.workCapacityJoules / 1000).toFixed(1)} kJ</strong>
        </div>
      </div>
      <dl className="charts-power-facts">
        {modelFacts(profile).map((fact) => (
          <div key={fact.term}>
            <dt>{fact.term}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
      {profile.reasons.length > 0 && (
        // A model can exist and still carry a reason: where the fit was refused, these two
        // numbers lean on the typed FTP. Showing the reason only in the empty state would
        // leave the page at its most confident exactly where it is least measured.
        <ul className="charts-power-reasons">
          {profile.reasons.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <ul className="charts-power-explanations">
        {profile.explanations.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}

export function PowerCurveFigure({
  summary,
  loading,
  recordingHint,
}: {
  summary: ChartsSummary;
  today: string;
  loading: boolean;
  /** Which sources this instance records power with; the page reads it, not the server. */
  recordingHint?: string;
}) {
  const [selected, setSelected] = useState<number>(3600);
  const profile = summary.powerProfile;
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
  const predictions = predictionDurationsSeconds.map((seconds) => predictPower(profile, seconds)!);
  const prediction = predictions.find((item) => item.durationSeconds === selected)!;
  return (
    <div className="charts-power">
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
          { label: 'Measured, your best efforts', keyClass: 'charts-key-power-measured' },
          { label: 'Extrapolated by the model', keyClass: 'charts-key-power-extrapolated' },
          {
            // The drawn line names itself 'Profile FTP' when no fit was possible, so the key
            // has to say the same thing: one reference line cannot be two different terms.
            label: profile.model.source === 'profile-ftp' ? 'Profile FTP' : 'Critical power',
            keyClass: 'charts-key-critical-power',
          },
        ]}
        loading={loading}
        chart={
          geometry ? (
            // A phone keeps the plot at its drawn height and scrolls it sideways: scaling
            // a 1000-by-240 drawing into a 350-pixel column would leave the labels at four
            // pixels and the curve under one pixel thick.
            <div
              className="charts-power-scroll"
              tabIndex={0}
              role="group"
              aria-label="Power curve plot, scrollable sideways"
            >
              <CurvePlot profile={profile} geometry={geometry} />
            </div>
          ) : (
            <div className="charts-plot" />
          )
        }
        headers={['Duration', 'Power', 'Range', 'Basis']}
        rows={predictions.map(predictionRow)}
      />
      <div className="charts-power-panels">
        <PredictionPanel
          profile={profile}
          prediction={prediction}
          selected={selected}
          onSelect={setSelected}
        />
        <ModelPanel profile={profile} />
      </div>
    </div>
  );
}
