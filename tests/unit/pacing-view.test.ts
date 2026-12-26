import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  defaultBikeSetup,
  type CourseEstimate,
  type CyclingPacing,
  type CyclingPacingPlan,
} from '@athlete-panel/contracts';
import { planCourse } from '../../plugins/race-analysis/pacing';
import {
  analysisWithPacingEstimate,
  estimateFromPlan,
  planForRevision,
} from '../../plugins/race-analysis/estimate';
import {
  type Draft,
  PacingPlanView,
  PacingTab,
  SetupNotice,
  draftProblem,
  hoursFieldSeconds,
  hoursFieldText,
} from '../../plugins/race-analysis/pacing-tab';
import { forecastReadBlock } from '../../plugins/race-analysis/forecast-lines';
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

describe('reading a forecast while entries are unsaved', () => {
  /**
   * Reading a forecast replans the *saved* settings and rewrites the stored reading. With
   * entries typed and not yet saved, it used to go ahead and the reload then discarded them
   * without a word. The entries are now kept across the reload, and the read waits.
   */
  it('holds the read back while entries are unsaved, and says why', () => {
    const block = forecastReadBlock({ hasPoint: true, draftPending: true });
    expect(block).toContain('Save or discard the entries above first');
  });

  it('lets the read through once the entries are saved or discarded', () => {
    expect(forecastReadBlock({ hasPoint: true, draftPending: false })).toBeNull();
  });

  it('asks for a course first, which is the older of the two reasons', () => {
    expect(forecastReadBlock({ hasPoint: false, draftPending: false })).toContain(
      'Upload a course',
    );
    expect(forecastReadBlock({ hasPoint: false, draftPending: true })).toContain('Upload a course');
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

describe('the finish time a cycling race is planned around', () => {
  const track = { distanceMeters: 20000 };

  it('comes from the pacing plan, not from past running efforts', () => {
    const made = plan();
    const estimate = estimateFromPlan(made, track)!;
    expect(estimate.source).toBe('pacing-plan');
    expect(estimate.seconds).toBe(made.seconds);
    expect(estimate.lowSeconds).toBe(made.lowSeconds);
    expect(estimate.highSeconds).toBe(made.highSeconds);
    // What the nutrition schedule and the cutoff margins were missing entirely.
    expect(estimate.seconds).toBeGreaterThan(0);
  });

  it('carries a pace and the time of each section, which race day needs', () => {
    const made = plan();
    const estimate = estimateFromPlan(made, track)!;
    expect(estimate.paceSecondsPerKm).toBeCloseTo(made.seconds / 20, 1);
    expect(estimate.sectionSeconds).toEqual(made.sections.map((section) => section.seconds));
  });

  it('leaves the two figures a watts plan does not fit as null, never as zero', () => {
    // Shown as zero they would read as a measurement of zero climbing cost and no slowdown.
    const estimate = estimateFromPlan(plan(), track)!;
    expect(estimate.climbSecondsPer100m).toBeNull();
    expect(estimate.fatiguePerHour).toBeNull();
    expect(estimate.referenceCount).toBe(0);
  });

  it('answers nothing when there is no plan or no course to measure it over', () => {
    expect(estimateFromPlan(null, track)).toBeNull();
    expect(estimateFromPlan(plan(), null)).toBeNull();
    expect(estimateFromPlan(plan(), { distanceMeters: 0 })).toBeNull();
  });
});

describe('what the plan says it was built on', () => {
  it('counts the rides with power behind a measured model', () => {
    const html = render(createElement(PacingPlanView, { plan: plan(), units: 'metric' }));
    expect(html).toContain('40 rides');
    expect(html).toContain('with power · good confidence');
  });

  it('names the FTP instead of counting rides that gave the model nothing', () => {
    // The cell read "N rides with power · good confidence" over two figures typed by hand.
    const seeded = plan();
    const html = render(
      createElement(PacingPlanView, {
        plan: { ...seeded, model: { ...seeded.model, source: 'profile-ftp' as const } },
        units: 'metric',
      }),
    );
    expect(html).toContain('Your FTP');
    expect(html).toContain('typed, not measured');
    // The cell no longer credits the rides with power, which gave a seeded model nothing.
    expect(html).not.toContain('with power · ');
  });
});

describe('a plan against the course it was solved for', () => {
  const pacingFor = (revision: number, plan: CyclingPacingPlan | null): CyclingPacing => ({
    race: { id: '00000000-0000-4000-8000-000000000001', title: 'Test race', date: '2027-06-12' },
    revision,
    setup: defaultBikeSetup,
    setupSource: 'race',
    objective: 'recommended',
    arriveBySeconds: null,
    plan,
    reasons: [],
    weather: null,
    forecastPoint: null,
    forecastReasons: [],
  });

  it('shows a plan solved for the revision the course is on', () => {
    const made = plan();
    expect(planForRevision(pacingFor(7, made), 7)).toBe(made);
  });

  it('withholds one solved for a revision the course has moved past', () => {
    // Course and Pacing bump the same revision, so before both sides reloaded after either
    // save, targets for ground the athlete had already replaced stayed on the screen with
    // nothing saying so.
    expect(planForRevision(pacingFor(6, plan()), 7)).toBeNull();
    expect(planForRevision(pacingFor(8, plan()), 7)).toBeNull();
  });

  it('has nothing to show for a race with no plan at all', () => {
    expect(planForRevision(pacingFor(7, null), 7)).toBeNull();
    expect(planForRevision(null, 7)).toBeNull();
  });
});

describe('the analysis a cycling race shows everywhere', () => {
  const made = plan();
  const analysis: {
    revision: number;
    estimate: CourseEstimate | null;
    estimateReasons: string[];
    course: { analysis: { distanceMeters: number } } | null;
  } = {
    revision: 7,
    estimate: null,
    estimateReasons: ['Add a past running or hiking effort to estimate your finish.'],
    course: { analysis: { distanceMeters: 18000 } },
  };
  const pacingFor = (revision: number, reasons: string[] = []) =>
    ({
      race: { id: '00000000-0000-4000-8000-000000000001', title: 'Test race', date: '2027-06-12' },
      revision,
      setup: defaultBikeSetup,
      setupSource: 'race',
      objective: 'recommended',
      arriveBySeconds: null,
      plan: made,
      reasons,
    }) as CyclingPacing;

  it('puts the plan finish and the plan reasons in place of the running ones', () => {
    const shown = analysisWithPacingEstimate(analysis, pacingFor(7));
    expect(shown.estimate?.source).toBe('pacing-plan');
    expect(shown.estimate?.seconds).toBe(made.seconds);
    // The running prompt a cycling race can never satisfy is gone rather than shown beside it.
    expect(shown.estimateReasons).toEqual([]);
    expect(shown.revision).toBe(7);
  });

  it('carries the plan reasons when there is no plan to show', () => {
    const shown = analysisWithPacingEstimate(
      analysis,
      pacingFor(7, ['Record more rides with power.']),
    );
    expect(shown.estimateReasons).toEqual(['Record more rides with power.']);
  });

  it('shows no finish at all when the course has moved past the plan', () => {
    // A reload answers with this, and the scenarios recompute their preview from it, so a
    // stale plan reaching it would put out-of-date targets behind an Apply dialog.
    expect(analysisWithPacingEstimate(analysis, pacingFor(6)).estimate).toBeNull();
  });

  it('shows no finish for a race whose plan has not loaded', () => {
    expect(analysisWithPacingEstimate(analysis, null).estimate).toBeNull();
  });
});

describe('the Pacing tab against a course that has moved on', () => {
  const tab = (planRevision: number, courseRevision: number, loadError: string | null = null) =>
    renderToStaticMarkup(
      createElement(PacingTab, {
        raceId: '00000000-0000-4000-8000-000000000001',
        request: (() => {
          throw new Error('no request in this render');
        }) as never,
        units: 'metric',
        onOpenCourse: () => {},
        onEditorChange: () => {},
        reloadAll: async () => null,
        courseRevision,
        pacing: {
          value: {
            race: {
              id: '00000000-0000-4000-8000-000000000001',
              title: 'Test race',
              date: '2027-06-12',
            },
            revision: planRevision,
            setup: defaultBikeSetup,
            setupSource: 'race',
            objective: 'recommended',
            arriveBySeconds: null,
            plan: plan(),
            reasons: [],
            weather: null,
            forecastPoint: null,
            forecastReasons: [],
          } as CyclingPacing,
          loadError,
          loading: false,
          reload: async () => null,
          clearDraftOnReload: () => {},
        },
      }),
    );

  it('shows the targets while the plan and the course agree', () => {
    const html = tab(7, 7);
    expect(html).toContain('Section by section');
    expect(html).not.toContain('out of date');
    expect(html).not.toContain('disabled=""');
  });

  it('withholds the targets and the save once the course has moved past them', () => {
    // A failed plan reload keeps the previous answer in the hook, so without this the tab
    // showed watts for ground that had been replaced and then submitted their revision.
    const html = tab(6, 7);
    expect(html).toContain('out of date');
    expect(html).not.toContain('Section by section');
    expect(html).toContain('disabled=""');
    expect(html).toContain('Reload the plan');
  });

  it('says why the plan is old when its reload is what failed', () => {
    expect(tab(6, 7, 'Unable to load this pacing plan.')).toContain(
      'Unable to load this pacing plan.',
    );
  });
});
