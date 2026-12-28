import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  cyclingPowerSummarySchema,
  meanMaxDurationsSeconds,
  type PowerProfile,
} from '@athlete-panel/contracts';
import {
  powerProfileFrom,
  predictPower,
  sustainableWatts,
} from '../../plugins/activity-records/power-model';
import { PowerCurveFigure } from '../../plugins/cycling-power/power-curve-figure';
import {
  builtOnHeadline,
  curveGeometry,
  durationLabel,
  logPosition,
  modelFacts,
  modelTerms,
  nearestReading,
  readingText,
} from '../../plugins/cycling-power/power-curve';
import { powerProfileFixture } from '../fixtures/power';

/** The curve a fixture profile does not carry: one point per duration of the table. */
function profileWithCurve(overrides: Parameters<typeof powerProfileFixture>[0] = {}) {
  const base = powerProfileFixture(overrides);
  const model = base.model!;
  return {
    ...base,
    longestMeasuredSeconds: 18000,
    curve: meanMaxDurationsSeconds
      .filter((seconds) => seconds >= 60 && seconds <= 18000)
      .map((seconds) => ({
        durationSeconds: seconds,
        watts: Number(
          Math.min(1200, model.criticalPowerWatts + model.workCapacityJoules / seconds).toFixed(1),
        ),
        activityId: null,
        localDate: null,
      })),
  } satisfies PowerProfile;
}

describe('the summary this plugin answers with', () => {
  it('carries the profile and nothing else', () => {
    const profile = profileWithCurve();
    expect(cyclingPowerSummarySchema.parse({ profile })).toEqual({ profile });
  });

  it('carries null when nothing was read', () => {
    expect(cyclingPowerSummarySchema.parse({ profile: null })).toEqual({ profile: null });
  });
});

describe('placing a duration on the axis', () => {
  it('spaces the decades evenly, which is the point of a logarithmic axis', () => {
    expect(logPosition(60, 60, 86400)).toBeCloseTo(0, 6);
    expect(logPosition(86400, 60, 86400)).toBeCloseTo(1, 6);
    const tenfold = logPosition(600, 60, 86400) - logPosition(60, 60, 86400);
    const anotherTenfold = logPosition(6000, 60, 86400) - logPosition(600, 60, 86400);
    expect(anotherTenfold).toBeCloseTo(tenfold, 6);
  });

  it('writes a duration the way the athlete reads it', () => {
    expect(durationLabel(30)).toBe('30 s');
    expect(durationLabel(300)).toBe('5 min');
    expect(durationLabel(3600)).toBe('1 h');
    expect(durationLabel(86400)).toBe('24 h');
    expect(durationLabel(5400)).toBe('1.5 h');
  });
});

describe('the drawn curve', () => {
  const profile = profileWithCurve();
  const geometry = curveGeometry(profile, (seconds) => sustainableWatts(profile.model!, seconds))!;

  it('draws every measured point and nothing else as measured', () => {
    expect(geometry.measured).toHaveLength(profile.curve.length);
    expect(geometry.measured[0]!.x).toBe(0);
    expect(geometry.measured.at(-1)!.y).toBeGreaterThan(geometry.measured[0]!.y);
  });

  it('continues past the longest effort as extrapolation, from where it stopped', () => {
    expect(geometry.toSeconds).toBe(86400);
    expect(geometry.extrapolated[0]).toEqual(geometry.measured.at(-1));
    expect(geometry.extrapolated.at(-1)!.x).toBe(1);
    expect(geometry.extrapolated.length).toBeGreaterThan(1);
  });

  it('places the critical-power line and a readable watt grid', () => {
    expect(geometry.criticalPowerY).toBeGreaterThan(0);
    expect(geometry.criticalPowerY).toBeLessThan(1);
    expect(geometry.wattLines.length).toBeGreaterThan(1);
    expect(geometry.ticks.map((tick) => tick.label)).toContain('1 h');
  });

  it('draws nothing from a curve with fewer than two points', () => {
    expect(curveGeometry({ ...profile, curve: [] }, () => 200)).toBeNull();
  });

  it('keeps a typed FTP standing well above the rides inside the drawing', () => {
    // 150 W rides under a 260 W FTP: the figure every surface shows is the one the fit was
    // refused for, and a scale taken from the measurements alone left its reference line,
    // its label and most of the dashed curve outside the box entirely.
    const seeded = {
      ...profileWithCurve({ criticalPowerWatts: 260, workCapacityJoules: 20000 }),
      model: {
        criticalPowerWatts: 260,
        workCapacityJoules: 20000,
        fittedDurationsSeconds: [],
        source: 'profile-ftp' as const,
        fadePerHour: 0.02,
        fadeSource: 'assumed' as const,
      },
      curve: profileWithCurve().curve.map((point) => ({ ...point, watts: 150 })),
    } satisfies PowerProfile;
    const drawn = curveGeometry(seeded, (seconds) => sustainableWatts(seeded.model!, seconds))!;
    expect(drawn.topWatts).toBeGreaterThanOrEqual(260);
    expect(drawn.criticalPowerY).toBeGreaterThan(0);
    expect(drawn.criticalPowerY).toBeLessThan(1);
    for (const point of [...drawn.measured, ...drawn.extrapolated]) {
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(1);
    }
  });
});

describe('what the page says before a watt is read', () => {
  it('leads with how many rides carried a power meter', () => {
    expect(builtOnHeadline(profileWithCurve({ meteredRideCount: 112 }))).toContain('112 rides');
    expect(builtOnHeadline(profileWithCurve({ meteredRideCount: 6 }))).toContain(
      'starting point, not a verdict',
    );
    expect(builtOnHeadline(profileWithCurve({ meteredRideCount: 0 }))).toContain(
      'No ride in this period',
    );
  });

  it('replaces the fitting window with the typed FTP when the fit was refused', () => {
    const facts = modelFacts(profileWithCurve({ source: 'profile-ftp' })).join(' ');
    expect(facts).toContain('come from the FTP in your profile, not a fit');
    expect(facts).not.toContain('Fitted on');
  });

  it('names the fitting window, the bounds and how far the table reaches, in two sentences', () => {
    const facts = modelFacts(profileWithCurve());
    expect(facts).toHaveLength(2);
    const said = facts.join(' ');
    expect(said).toContain('2 to 20 minutes');
    expect(said).toContain('between 50 and 600 W');
    expect(said).toContain('between 5 and 40 kJ');
    expect(said).toContain('assumed');
  });

  it('says what each of the two figures means, without assuming the term is known', () => {
    const terms = modelTerms(profileWithCurve().model!);
    expect(terms.criticalPower.meaning).toContain('not your FTP');
    expect(terms.criticalPower.meaning).toContain('a clock starts running');
    // Work capacity is stated as something spendable, with a figure an athlete can picture.
    expect(terms.workCapacity.meaning).toContain('seconds at 50 W over it');
    expect(terms.workCapacity.meaning).toContain('fills it back up');
  });
});

describe('reading the curve at a duration', () => {
  const geometry = () =>
    curveGeometry(profileWithCurve(), (seconds) =>
      sustainableWatts(profileWithCurve().model!, seconds),
    )!;

  it('carries the duration and the watts of every point it draws', () => {
    const { readings } = geometry();
    expect(readings.length).toBeGreaterThan(10);
    expect(readings.map((reading) => reading.seconds)).toEqual(
      [...readings.map((reading) => reading.seconds)].sort((a, b) => a - b),
    );
    // No duration is offered twice, once as measured and once as modelled.
    expect(new Set(readings.map((reading) => reading.seconds)).size).toBe(readings.length);
    expect(readings.filter((reading) => reading.basis === 'measured').length).toBeGreaterThan(1);
    expect(readings.filter((reading) => reading.basis === 'extrapolated').length).toBeGreaterThan(
      1,
    );
  });

  it('answers with the point nearest the place on the axis that was asked about', () => {
    const { readings } = geometry();
    // Two modelled samples can land on the same drawn place; either answers that place.
    for (const reading of readings)
      expect(readings[nearestReading(geometry(), reading.x)]!.x).toBe(reading.x);
    expect(nearestReading(geometry(), -1)).toBe(0);
    expect(nearestReading(geometry(), 2)).toBe(readings.length - 1);
  });

  it('gives the exact watts in words, and a planning range only where it extrapolates', () => {
    const profile = profileWithCurve();
    const { readings } = geometry();
    const measured = readings.find((reading) => reading.basis === 'measured')!;
    const modelled = readings.find((reading) => reading.basis === 'extrapolated')!;
    const said = readingText(measured, predictPower(profile, measured.seconds));
    expect(said).toContain(`${Math.round(measured.watts)} W`);
    expect(said).toContain(durationLabel(measured.seconds));
    expect(said).toContain('measured');
    const modelledText = readingText(modelled, predictPower(profile, modelled.seconds));
    expect(modelledText).toContain('extrapolated');
    expect(modelledText).toContain('Planning range');
    expect(modelledText).toContain('not a calibrated confidence interval');
  });
});

describe('the page itself', () => {
  const render = (profile: PowerProfile | null) =>
    renderToStaticMarkup(createElement(PowerCurveFigure, { profile, loading: false }));

  it('says what is missing instead of drawing a curve it cannot support', () => {
    const html = render(
      powerProfileFixture({ model: false, meteredRideCount: 1, reasons: ['Ride two more.'] }),
    );
    expect(html).toContain('No power curve for this period yet');
    expect(html).toContain('Ride two more.');
  });

  it('puts the rides and the confidence above the curve', () => {
    const html = render(profileWithCurve({ meteredRideCount: 112, confidence: 'good' }));
    expect(html.indexOf('with a power meter')).toBeLessThan(html.indexOf('Mean-maximal curve'));
    expect(html).toContain('112');
    expect(html).toContain('confidence in the curve');
  });

  it('reads the curve itself instead of a values table or a duration picker', () => {
    const html = render(profileWithCurve());
    expect(html).not.toContain('View values');
    expect(html).not.toContain('How long at how many watts?');
    expect(html).toContain('use the arrow keys, for the watts at a duration');
  });

  it('never calls an FTP-seeded model a fit, and says where its figures came from', () => {
    const html = render(
      profileWithCurve({
        source: 'profile-ftp',
        criticalPowerWatts: 260,
        reasons: ['Your 2 to 20 minute efforts read as steady riding.'],
      }),
    );
    expect(html).toContain('Your model, from your profile FTP');
    expect(html).toContain('come from the FTP in your profile, not a fit');
    expect(html).not.toContain('Fitted on');
    // The reference line is a typed FTP, not a critical power, so it is not labelled CP.
    expect(html).toContain('Profile FTP');
    expect(html).not.toContain('>CP<');
  });

  it('keeps the reason the fit was refused on screen beside the figures it produced', () => {
    const reason = 'Your 2 to 20 minute efforts read as steady riding.';
    const html = render(profileWithCurve({ source: 'profile-ftp', reasons: [reason] }));
    expect(html).toContain('cycling-power-reasons');
    expect(html).toContain(reason);
    // A measured fit carries no reason, so the block is absent rather than empty.
    expect(render(profileWithCurve())).not.toContain('cycling-power-reasons');
  });

  it('shows the model and prints every sentence the model side attaches to it', () => {
    const explanations = powerProfileFrom({
      curves: [],
      rideCount: 0,
      from: '2026-07-11',
      to: '2027-07-10',
    }).explanations;
    // The sentence that keeps this page apart from the hand-typed FTP comes from the model
    // itself, so the page repeats it rather than writing a second version of it.
    expect(explanations.join(' ')).toContain('Critical power is not FTP');
    const html = render(profileWithCurve({ explanations }));
    expect(html).toContain('Critical power');
    expect(html).toContain('Work capacity above it');
    for (const line of explanations) expect(html).toContain(line.slice(0, 40));
  });
});

describe('the plot on a phone', () => {
  it('sits in a scroller that a keyboard can reach', () => {
    const markup = renderToStaticMarkup(
      createElement(PowerCurveFigure, { profile: profileWithCurve(), loading: false }),
    );
    expect(markup).toContain('cycling-power-scroll');
    expect(markup).toContain('scrollable sideways');
  });
});

describe('the extrapolated part against the duration answers', () => {
  it('stays within a few watts of the model it is drawn from', () => {
    // The reviewer's case: thirty-minute rides, so the measured part ends well before the
    // axis does and most of the curve is the model's answer.
    const base = profileWithCurve();
    const profile = {
      ...base,
      longestMeasuredSeconds: 1800,
      curve: base.curve.filter((point) => point.durationSeconds <= 1800),
    } satisfies PowerProfile;
    const geometry = curveGeometry(profile, (seconds) => sustainableWatts(profile.model!, seconds));
    expect(geometry).not.toBeNull();
    const { extrapolated, topWatts, fromSeconds, toSeconds } = geometry!;
    // Read the drawn curve back at six hours and compare it with the model's own answer.
    const x = logPosition(21600, fromSeconds, toSeconds);
    const after = extrapolated.findIndex((point) => point.x >= x);
    expect(after).toBeGreaterThan(0);
    const left = extrapolated[after - 1]!;
    const right = extrapolated[after]!;
    const share = (x - left.x) / (right.x - left.x);
    const drawnWatts = (1 - (left.y + (right.y - left.y) * share)) * topWatts;
    const answered = sustainableWatts(profile.model!, 21600);
    expect(Math.abs(drawnWatts - answered)).toBeLessThan(5);
  });
});
