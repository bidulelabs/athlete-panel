import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultBikeSetup, type CyclingPacingPlan } from '@athlete-panel/contracts';
import { planCourse } from '../../plugins/race-analysis/pacing';
import {
  type Draft,
  PacingPlanView,
  SetupNotice,
  draftProblem,
  hoursFieldSeconds,
  hoursFieldText,
} from '../../plugins/race-analysis/pacing-tab';
import { pacingTrack, powerProfileFixture } from '../fixtures/power';

const plan = (): CyclingPacingPlan =>
  planCourse({
    track: pacingTrack([
      { lengthMeters: 8000 },
      { lengthMeters: 5000, ascentMeters: 350 },
      { lengthMeters: 5000, descentMeters: 350 },
    ]),
    terrain: 2,
    sectionTerrain: {},
    setup: defaultBikeSetup,
    objective: 'recommended',
    arriveBySeconds: null,
    evidence: {
      profile: powerProfileFixture(),
      holdOut: { ridesReplayed: 4, medianErrorShare: 0.06 },
      descent: { bands: [], ridesMeasured: 0 },
    },
  }).plan!;

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(element);

describe('a pacing plan on the screen', () => {
  const html = render(createElement(PacingPlanView, { plan: plan(), units: 'metric' }));

  it('shows the finish with its range and the power behind it', () => {
    const made = plan();
    expect(html).toContain('Finish');
    expect(html).toContain(`${made.averageWatts} W`);
    expect(html).toContain('Critical power');
    expect(html).toContain(`${made.meteredRideCount} rides`);
  });

  it('marks a descent as coasted rather than giving it a target', () => {
    expect(html).toContain('Coast');
    expect(html).toContain('data-kind="descent"');
    const descent = plan().sections.find((section) => section.kind === 'descent')!;
    expect(html).toContain(`up to ${descent.speedKmh.toFixed(1)} km/h`);
  });

  it('distinguishes a descent by more than colour', () => {
    // The row carries its kind as data and its name in words; the figure hatches it.
    expect(html).toContain('Descent');
    expect(html).toContain('Climb');
  });

  it('prints every assumption the plan made, and says it writes nothing', () => {
    for (const line of plan().explanations) expect(html).toContain(line.slice(0, 40));
    expect(html).toContain('Nothing here writes a workout or changes your profile');
  });

  it('shows the reserve left at its lowest point', () => {
    expect(html).toContain('Reserve at its lowest');
    expect(html).toContain('kJ left');
  });
});

describe('the time to arrive by', () => {
  it('reads hours and minutes and refuses anything else', () => {
    expect(hoursFieldSeconds('6:30')).toBe(23400);
    expect(hoursFieldSeconds(' 12:05 ')).toBe(43500);
    expect(hoursFieldSeconds('6:60')).toBeNull();
    expect(hoursFieldSeconds('630')).toBeNull();
    expect(hoursFieldSeconds('')).toBeNull();
  });

  it('writes a stored time back into the field it came from', () => {
    expect(hoursFieldText(23400)).toBe('6:30');
    expect(hoursFieldText(3600)).toBe('1:00');
    expect(hoursFieldText(null)).toBe('');
    expect(hoursFieldSeconds(hoursFieldText(43500))).toBe(43500);
  });
});

describe('what stops a setup being saved', () => {
  const draft = (
    setup: Draft['setup'] = defaultBikeSetup,
    objective: Draft['objective'] = 'recommended',
    arriveBy = '',
  ): Draft => ({ setup, objective, arriveBy });

  it('accepts entries inside their stated ranges', () => {
    expect(draftProblem(draft(), null)).toBeNull();
  });

  it('names the entries when one is outside its range', () => {
    expect(draftProblem(draft({ ...defaultBikeSetup, cdaSquareMeters: 0.9 }), null)).toContain(
      'stated range',
    );
  });

  it('asks for a time when arriving by one is the objective', () => {
    expect(draftProblem(draft(defaultBikeSetup, 'arrive-by'), null)).toContain('6:30');
    expect(draftProblem(draft(defaultBikeSetup, 'arrive-by', '6:30'), 23400)).toBeNull();
  });
});

describe('where an unsaved setup came from', () => {
  it('says the defaults are defaults, with their figures', () => {
    const html = render(createElement(SetupNotice, { setupSource: 'default', edited: false }));
    expect(html).toContain(`${defaultBikeSetup.totalMassKg} kg`);
    expect(html).toContain('before you trust a watt');
  });

  it('says a carried-over setup is carried over', () => {
    expect(
      render(createElement(SetupNotice, { setupSource: 'previous-race', edited: false })),
    ).toContain('previous cycling race');
  });

  it('says nothing once the setup belongs to this race or is being edited', () => {
    expect(render(createElement(SetupNotice, { setupSource: 'race', edited: false }))).toBe('');
    expect(render(createElement(SetupNotice, { setupSource: 'default', edited: true }))).toBe('');
  });
});
