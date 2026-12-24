import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  chartsSummarySchema,
  emptyWorkspace,
  meanMaxDurationsSeconds,
  type ChartsSummaryInput,
  type PowerProfile,
} from '@athlete-panel/contracts';
import { powerProfileFrom, sustainableWatts } from '../../plugins/activity-records/power-model';
import { chartsSummary } from '../../plugins/charts/summary';
import { PowerCurveFigure } from '../../plugins/charts/power-curve-figure';
import {
  builtOnHeadline,
  curveGeometry,
  durationLabel,
  logPosition,
  modelFacts,
  predictionDurationsSeconds,
} from '../../plugins/charts/power-curve';
import { powerProfileFixture } from '../fixtures/power';
import { chartsFirstWeek } from '../fixtures/charts';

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

const selection = (template: ChartsSummaryInput['template']): ChartsSummaryInput => ({
  template,
  weekStart: chartsFirstWeek,
  weeks: 4,
});

describe('the power profile in a charts summary', () => {
  it('is carried only by the power template', () => {
    const profile = profileWithCurve();
    const made = chartsSummary(emptyWorkspace(), selection('power-curve'), profile);
    expect(chartsSummarySchema.parse(made)).toEqual(made);
    expect(made.powerProfile).toEqual(profile);
    expect(
      chartsSummary(emptyWorkspace(), selection('volume-and-climbing'), profile).powerProfile,
    ).toBeNull();
  });

  it('is null when nothing was read', () => {
    expect(chartsSummary(emptyWorkspace(), selection('power-curve')).powerProfile).toBeNull();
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
    const facts = modelFacts(profileWithCurve({ source: 'profile-ftp' }));
    expect(facts[0]!.term).toBe('Where these come from');
    expect(facts[0]!.value).toContain('the FTP in your profile, not a fit');
  });

  it('names the fitting window, the bounds and how far the table reaches', () => {
    const said = modelFacts(profileWithCurve())
      .map((fact) => `${fact.term}: ${fact.value}`)
      .join(' · ');
    expect(said).toContain('2 to 20 minutes');
    expect(said).toContain('50–600 W');
    expect(said).toContain('5–40 kJ');
    expect(said).toContain('assumed');
  });
});

describe('the page itself', () => {
  const render = (profile: PowerProfile | null) =>
    renderToStaticMarkup(
      createElement(PowerCurveFigure, {
        summary: { ...chartsSummary(emptyWorkspace(), selection('power-curve'), profile) },
        today: '2027-04-02',
        loading: false,
      }),
    );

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

  it('offers every preset duration and answers the one selected', () => {
    const html = render(profileWithCurve());
    for (const seconds of predictionDurationsSeconds)
      expect(html).toContain(`>${durationLabel(seconds)}<`);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('How long at how many watts?');
  });

  it('labels the answer measured or extrapolated and never dresses one as the other', () => {
    const html = render(profileWithCurve());
    // One hour is in the table, so the selected answer is measured.
    expect(html).toContain('data-basis="measured"');
    expect(html).toContain('>Measured<');
    // The values table still shows the durations past the table as extrapolated.
    expect(html).toContain('Extrapolated');
  });

  it('calls the range a planning range, in those words', () => {
    expect(render(profileWithCurve())).toContain(
      'planning range, not a calibrated confidence interval',
    );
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
    expect(html).toContain('Where these come from');
    expect(html).not.toContain('Fitted on');
    // The reference line is a typed FTP, not a critical power, so it is not labelled CP.
    expect(html).toContain('Profile FTP');
    expect(html).not.toContain('>CP<');
  });

  it('keeps the reason the fit was refused on screen beside the figures it produced', () => {
    const reason = 'Your 2 to 20 minute efforts read as steady riding.';
    const html = render(profileWithCurve({ source: 'profile-ftp', reasons: [reason] }));
    expect(html).toContain('charts-power-reasons');
    expect(html).toContain(reason);
    // A measured fit carries no reason, so the block is absent rather than empty.
    expect(render(profileWithCurve())).not.toContain('charts-power-reasons');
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
      createElement(PowerCurveFigure, {
        summary: {
          ...chartsSummary(emptyWorkspace(), selection('power-curve'), profileWithCurve()),
        },
        today: '2027-04-02',
        loading: false,
      }),
    );
    expect(markup).toContain('charts-power-scroll');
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
