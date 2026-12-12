import { describe, expect, it } from 'vitest';
import {
  racePlanSchema,
  type CourseEstimate,
  type CourseSection,
  type NutritionProduct,
  type RaceAnalysis,
  type RacePlan,
} from '@athlete-panel/contracts';
import { carryPlan } from '../../plugins/race-analysis/carry';
import { raceCardContent, raceCardHasContent } from '../../plugins/race-analysis/race-card';
import { raceCardFile, raceCardFileName } from '../../plugins/race-analysis/race-card-file';
import { adjustedEstimate, stationArrivals } from '../../plugins/race-analysis/race-day';

const planId = '00000000-0000-4000-8000-0000000000a1';
const raceId = '00000000-0000-4000-8000-0000000000a2';
const courseId = '00000000-0000-4000-8000-0000000000a3';
const gelId = '00000000-0000-4000-8000-0000000000a4';
const sections: CourseSection[] = [0, 1].map((index) => ({
  id: `00000000-0000-4000-8000-00000000030${index}`,
  index,
  fromMeters: index * 10000,
  toMeters: (index + 1) * 10000,
  ascentMeters: 400,
  descentMeters: 0,
}));
const estimate = {
  seconds: 7200,
  lowSeconds: 6000,
  highSeconds: 8400,
  sectionSeconds: [3600, 3600],
} as CourseEstimate;
const coursePoints = Array.from({ length: 41 }, (_, index) => ({
  distanceMeters: index * 500,
  latitude: 45,
  longitude: 6,
  elevationMeters: 1000 + index * 10,
  slopePercent: 2,
  segment: 0,
}));
const course = {
  id: courseId,
  filename: 'synthetic-course.gpx',
  analysis: { distanceMeters: 20000, ascentMeters: 800, points: coursePoints },
} as unknown as RaceAnalysis['course'];
const gel: NutritionProduct = {
  id: gelId,
  name: 'Synthetic gel',
  kind: 'gel',
  carbohydrateGrams: 25,
  fluidMillilitres: null,
  sodiumMilligrams: null,
  caffeineMilligrams: null,
  source: 'label',
  tolerance: 'comfortable',
};
const station = (
  name: string,
  distanceMeters: number,
  values: Partial<RacePlan['stations'][number]> = {},
) => ({
  id: crypto.randomUUID(),
  name,
  distanceMeters,
  cutoff: null,
  stopSeconds: 300,
  water: true,
  food: '',
  dropBag: [],
  action: '',
  source: '',
  verified: true,
  ...values,
});
const racePlan = (values: Record<string, unknown> = {}) =>
  racePlanSchema.parse({
    id: planId,
    revision: 4,
    eventId: raceId,
    target: 'Finish comfortably',
    briefing: '',
    pacing: [],
    assumptions: [],
    openQuestions: [],
    writtenFor: { courseId, target: 'Finish comfortably' },
    ...values,
  });

const gearItem = (number: number, values: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-0000000001${String(number).padStart(2, '0')}`,
  name: `Item ${number}`,
  where: 'Bag',
  mandatory: false,
  packed: false,
  ...values,
});
const nutritionWith = (values: Record<string, unknown> = {}) => ({
  targets: {
    carbohydrateGramsPerHour: null,
    fluidMillilitresPerHour: 500,
    sodiumMilligramsPerHour: null,
  },
  schedule: [{ productId: gelId, servings: 1, everyMinutes: 30 }],
  cues: [],
  daysBefore: '',
  breakfast: '',
  recovery: '',
  ...values,
});

function cardFor(
  plan: RacePlan,
  {
    withEstimate = true,
    products = [gel],
    capacity = 1000 as number | null,
    units = 'metric',
  } = {},
) {
  const raceDay = stationArrivals(withEstimate ? estimate : null, sections, plan);
  return raceCardContent({
    racePlan: plan,
    course,
    raceDay,
    carry: carryPlan(raceDay, plan.nutrition, products, capacity),
    products,
    units,
  });
}
const file = (card: ReturnType<typeof cardFor>, needsReview = false) =>
  raceCardFile({
    card,
    title: 'Synthetic Trail',
    dateText: 'Sunday 29 August 2027',
    downloadedOn: '23 November 2026 at 18:30',
    needsReview,
  });

describe('race card content', () => {
  it('lists start, stations and finish with times, cutoffs, the next leg and what to leave with', () => {
    const card = cardFor(
      racePlan({
        startTime: '07:00',
        stations: [
          station('Les Pins', 8000, {
            action: 'Refill bottles',
            cutoff: { dayOffset: 0, time: '12:00' },
            verified: false,
          }),
        ],
        nutrition: nutritionWith({
          targets: {
            carbohydrateGramsPerHour: 50,
            fluidMillilitresPerHour: 500,
            sodiumMilligramsPerHour: null,
          },
          cues: [{ when: 'Last climb', text: 'Keep a gel' }],
          breakfast: ' Rice and honey ',
        }),
      }),
    );
    expect(card.stops.map((stop) => stop.marker)).toEqual(['S', '1', 'F']);
    expect(card.stops[0]).toMatchObject({
      name: 'Start',
      distanceLabel: null,
      time: '07:00',
      action: '',
      carried: [
        { amount: expect.stringMatching(/^[\d.]+ L$/), name: 'water' },
        { amount: expect.stringMatching(/^\d+$/), name: 'Synthetic gel' },
      ],
      nextLeg: expect.stringMatching(/^8\.0 km · \d+ m up$/),
    });
    expect(card.stops[1]).toMatchObject({
      name: 'Les Pins',
      distanceLabel: '8.0 km',
      action: 'Refill bottles',
      notices: ['Not confirmed'],
      cutoff: { time: '12:00', margin: expect.stringMatching(/ margin$/) },
      cutoffMissed: false,
      nextLeg: expect.stringMatching(/^12\.0 km · \d+ m up$/),
    });
    expect(card.stops[1]!.carried.length).toBeGreaterThan(0);
    expect(card.stops[1]!.time).toMatch(/^\d\d:\d\d–\d\d:\d\d$/);
    expect(card.stops[2]).toMatchObject({
      name: 'Finish',
      distanceLabel: '20.0 km',
      time: null,
      carried: [],
      nextLeg: null,
    });
    expect(card.startTime).toBe('07:00');
    expect(card.expectedFinish).toMatch(/^\d\d:\d\d$/);
    expect(card.finishLikely).toEqual({
      low: expect.stringMatching(/^\d\d:\d\d$/),
      high: expect.stringMatching(/^\d\d:\d\d$/),
    });
    expect(card.timesFromStart).toBe(false);
    expect(card.foodRates).toEqual([
      { label: 'Carbohydrate', value: '50 g' },
      { label: 'Fluid', value: '500 ml' },
    ]);
    expect(card.foodSchedule).toEqual([{ name: 'Synthetic gel', rate: '1 × every 30 min' }]);
    expect(card.cues).toEqual([{ when: 'Last climb', text: 'Keep a gel' }]);
    expect(card.breakfast).toBe('Rice and honey');
    expect(card.writtenFor).toBe('Written for synthetic-course.gpx · target Finish comfortably');
    expect(card.revision).toBe(4);
    expect(card.warning).toBeNull();
  });

  it('leaves out the start time of a plan without one and keeps the stop duration off the card', () => {
    const card = cardFor(racePlan({ stations: [station('Les Pins', 8000)] }));
    expect(card.startTime).toBeNull();
    expect(card.stops[0]!.time).toBeNull();
    expect(JSON.stringify(card.stops)).not.toMatch(/moving|stop 5m|next /);
  });

  it('names a product that is no longer in the profile', () => {
    const card = cardFor(racePlan({ nutrition: nutritionWith() }), { products: [] });
    expect(card.foodSchedule).toEqual([{ name: 'Removed product', rate: '1 × every 30 min' }]);
  });

  it('writes an hourly rate for a product taken every hour or every ninety minutes', () => {
    const card = cardFor(
      racePlan({
        nutrition: nutritionWith({
          schedule: [
            { productId: gelId, servings: 2, everyMinutes: 60 },
            { productId: gelId, servings: 1, everyMinutes: 90 },
          ],
        }),
      }),
    );
    expect(card.foodSchedule.map((item) => item.rate)).toEqual([
      '2 × every hour',
      '1 × every 1h 30m',
    ]);
  });

  it('leaves the empty texts and an unset food plan out', () => {
    const card = cardFor(
      racePlan({
        briefing: '  ',
        nutrition: nutritionWith({
          targets: {
            carbohydrateGramsPerHour: null,
            fluidMillilitresPerHour: null,
            sodiumMilligramsPerHour: null,
          },
          schedule: [],
          recovery: ' ',
        }),
      }),
    );
    expect([card.briefing, card.breakfast, card.recovery]).toEqual(['', '', '']);
    expect([card.foodRates, card.foodSchedule]).toEqual([[], []]);
  });

  it('says what is unknown and does not invent a time or a quantity without an estimate', () => {
    const card = cardFor(racePlan({ stations: [station('Les Pins', 8000)] }), {
      withEstimate: false,
    });
    expect(card.expectedFinish).toBeNull();
    expect(card.finishLikely).toBeNull();
    expect(card.warning).toBe(
      'No finish estimate yet: arrival times and carry amounts are not shown.',
    );
    expect(card.stops.every((stop) => stop.time === null && stop.carried.length === 0)).toBe(true);
  });

  it('gives one warning, the most important one, when carry amounts are not complete', () => {
    const withFood = (values: Record<string, unknown>) =>
      racePlan({ startTime: '07:00', nutrition: nutritionWith(values) });
    const noFluid = {
      targets: {
        carbohydrateGramsPerHour: 50,
        fluidMillilitresPerHour: null,
        sodiumMilligramsPerHour: null,
      },
    };
    expect(cardFor(withFood(noFluid)).warning).toBe(
      'Water to carry is unknown: no fluid target and no fluid in the food plan.',
    );
    expect(cardFor(withFood({}), { capacity: null }).warning).toBe(
      'Carry capacity is unknown: water is not checked against it.',
    );
    expect(cardFor(withFood({ schedule: [] })).warning).toBe(
      'No food plan yet: products to carry are not shown.',
    );
  });

  it('flags the capacity overflow on the stop, and only there', () => {
    const card = cardFor(
      racePlan({
        nutrition: nutritionWith({
          targets: {
            carbohydrateGramsPerHour: null,
            fluidMillilitresPerHour: 3000,
            sodiumMilligramsPerHour: null,
          },
        }),
      }),
    );
    expect(card.stops[0]).toMatchObject({ overCapacity: true });
    const roomy = cardFor(racePlan({ nutrition: nutritionWith() }));
    expect(roomy.stops[0]!.overCapacity).toBe(false);
  });

  it('counts times from the start without a start time and gives no time to a station beyond the course', () => {
    const card = cardFor(
      racePlan({ stations: [station('Les Pins', 8000), station('Far Away', 90000)] }),
    );
    expect(card.timesFromStart).toBe(true);
    expect(card.expectedFinish).toMatch(/^\dh \d\dm$/);
    expect(card.finishLikely).toEqual({
      low: expect.stringMatching(/^\dh \d\dm$/),
      high: expect.stringMatching(/^\dh \d\dm$/),
    });
    expect(card.stops[1]!.time).toMatch(/^\dh \d\dm–\dh \d\dm$/);
    expect(card.stops[2]).toMatchObject({
      name: 'Far Away',
      distanceLabel: '90.0 km',
      time: null,
      carried: [],
      notices: ['Beyond the course'],
      nextLeg: null,
    });
  });

  it('writes distances in miles for imperial units', () => {
    const card = cardFor(racePlan({ stations: [station('Les Pins', 8000)] }), {
      units: 'imperial',
    });
    expect(card.stops[1]!.distanceLabel).toBe('5.0 mi');
    expect(card.stops[0]!.nextLeg).toMatch(/^5\.0 mi · [\d,]+ ft up$/);
  });

  it('names an earlier course, no course and an empty target', () => {
    expect(cardFor(racePlan({ writtenFor: { courseId: raceId, target: '' } })).writtenFor).toBe(
      'Written for an earlier course',
    );
    expect(cardFor(racePlan({ writtenFor: { courseId: null, target: '' } })).writtenFor).toBe(
      'Written for no course',
    );
  });

  it('gives the cutoff a time and a margin and flags a missed one', () => {
    const card = cardFor(
      racePlan({
        startTime: '07:00',
        finishCutoff: { dayOffset: 0, time: '08:00' },
        stations: [station('Les Pins', 8000, { cutoff: { dayOffset: 0, time: '07:10' } })],
      }),
    );
    expect(card.stops[1]).toMatchObject({
      cutoff: { time: '07:10', margin: expect.stringMatching(/ after the cutoff$/) },
      cutoffMissed: true,
    });
    expect(card.stops.at(-1)).toMatchObject({
      cutoff: { time: '08:00', margin: expect.stringMatching(/ after the cutoff$/) },
      cutoffMissed: true,
    });
    const onTime = cardFor(
      racePlan({
        startTime: '07:00',
        stations: [station('Les Pins', 8000, { cutoff: { dayOffset: 0, time: '12:00' } })],
      }),
    );
    expect(onTime.stops[1]!.cutoffMissed).toBe(false);
  });

  it('gives the finish no distance when the plan has no course', () => {
    const raceDay = stationArrivals(null, [], racePlan({ stations: [station('Les Pins', 8000)] }));
    const card = raceCardContent({
      racePlan: racePlan({ stations: [station('Les Pins', 8000)] }),
      course: null,
      raceDay,
      carry: null,
      products: [],
      units: 'metric',
    });
    expect(card.stops.at(-1)!.distanceLabel).toBeNull();
    expect(card.profile).toBeNull();
  });

  it('draws the course with the stations that are on it, numbered like the stops', () => {
    const card = cardFor(
      racePlan({ stations: [station('Les Pins', 8000), station('Far Away', 90000)] }),
    );
    expect(card.profile!.summary).toBe('20.0 km · 800 m up');
    expect(card.profile!.pins.map((pin) => pin.label)).toEqual(['S', '1', 'F']);
  });

  it('has nothing to show for a plan with a target only', () => {
    expect(raceCardHasContent(racePlan())).toBe(false);
    expect(raceCardHasContent(racePlan({ briefing: 'Easy start' }))).toBe(false);
    expect(raceCardHasContent(racePlan({ stations: [station('Les Pins', 8000)] }))).toBe(true);
    expect(raceCardHasContent(racePlan({ nutrition: nutritionWith({ schedule: [] }) }))).toBe(true);
    expect(raceCardHasContent(racePlan({ gear: [gearItem(1)] }))).toBe(true);
  });

  it('lists the gear in the order of the plan with its place, mandatory mark and tick', () => {
    const gear = [
      gearItem(2, { name: 'Headlamp', where: 'On me', mandatory: true, packed: true }),
      gearItem(1, { name: 'Spare shoes', where: '' }),
    ];
    expect(cardFor(racePlan({ gear })).gear).toEqual(gear);
    expect(cardFor(racePlan({ stations: [station('Les Pins', 8000)] })).gear).toEqual([]);
  });
});

describe('offline race card file', () => {
  const hostile = '<script>alert(1)</script> https://x "quoted" & <img src=x onerror=y>';
  const plan = racePlan({
    briefing: hostile,
    gear: [
      gearItem(1, {
        name: hostile,
        where: '<img src=x onerror=y> & "q"',
        mandatory: true,
        packed: true,
      }),
    ],
    stations: [station(hostile, 8000, { action: hostile })],
    nutrition: nutritionWith({
      targets: {
        carbohydrateGramsPerHour: null,
        fluidMillilitresPerHour: null,
        sodiumMilligramsPerHour: null,
      },
      schedule: [],
      cues: [{ when: hostile, text: hostile }],
      breakfast: hostile,
      recovery: hostile,
    }),
  });
  const html = file(cardFor(plan), false);

  it('escapes every typed text and has no script, src or href', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<[^>]*\b(?:src|href)\s*=/i);
    expect(html).toContain(
      '&lt;script&gt;alert(1)&lt;/script&gt; https://x &quot;quoted&quot; &amp;',
    );
  });

  it('draws a box per gear item, ticked when packed, with its place and mandatory mark', () => {
    const offlineCopy = file(
      cardFor(
        racePlan({
          gear: [
            gearItem(1, { name: 'Headlamp', where: 'On me', mandatory: true, packed: true }),
            gearItem(2, { name: 'Poles', where: '' }),
          ],
        }),
      ),
    );
    expect(offlineCopy).toContain('<h2');
    expect(offlineCopy).toContain('Gear</h2>');
    expect(offlineCopy).toContain(
      '<li><span class="box" aria-hidden="true">✓</span><span><span class="sr-only">Packed: </span>Headlamp · <b>Mandatory</b></span><small>On me</small></li>',
    );
    expect(offlineCopy).toContain(
      '<li><span class="box" aria-hidden="true"></span><span><span class="sr-only">Not packed: </span>Poles</span></li>',
    );
    expect(file(cardFor(racePlan({ stations: [station('Les Pins', 8000)] })))).not.toContain(
      'class="gear"',
    );
  });

  it('escapes the race title in the page title and the heading', () => {
    const titled = raceCardFile({
      card: cardFor(plan),
      title: '<b>Trail</b>',
      dateText: '',
      downloadedOn: 'today',
      needsReview: false,
    });
    expect(titled).not.toContain('<b>Trail');
    expect(titled).toContain('<title>Race card · &lt;b&gt;Trail&lt;/b&gt;</title>');
  });

  it('carries the plan revision, the download date and the review banner only when needed', () => {
    expect(html).toContain('plan revision 4');
    expect(html).toContain('downloaded on 23 November 2026 at 18:30 from plan revision 4');
    expect(html).not.toContain('needed review');
    expect(file(cardFor(plan), true)).toContain(
      'This plan needed review when this copy was downloaded',
    );
  });

  it('wraps long words and puts the profile, the route and one time on the page', () => {
    expect(html).toContain('overflow-wrap:anywhere');
    expect(html).toContain('@media (min-width:600px)');
    expect(html).toContain('<figure class="profile" role="img"');
    expect(html).toContain('<ol class="route">');
    expect(html.match(/class="time"/g)).toHaveLength(1);
  });

  it('draws no height dot for a station without a height and keeps its distance line', () => {
    const card = cardFor(racePlan({ stations: [station('Les Pins', 8000)] }));
    const withoutHeight = file({
      ...card,
      profile: {
        ...card.profile!,
        pins: card.profile!.pins.map((pin) =>
          pin.label === '1' ? { ...pin, topPercent: null } : pin,
        ),
      },
    });
    expect(withoutHeight.match(/class="vline"/g)).toHaveLength(3);
    expect(withoutHeight.match(/class="dot"/g)).toHaveLength(2);
    expect(withoutHeight).not.toContain('null');
    expect(html.match(/class="dot"/g)).toHaveLength(html.match(/class="vline"/g)!.length);
  });

  it('shows the assumption chips, the carried amounts and underlines a missed cutoff', () => {
    const missed = file(
      cardFor(
        racePlan({
          startTime: '07:00',
          weatherPercent: 4,
          weatherNote: 'Cold start',
          stations: [
            station('Les Pins', 8000, {
              action: 'Refill bottles',
              cutoff: { dayOffset: 0, time: '07:10' },
            }),
          ],
          nutrition: nutritionWith(),
        }),
      ),
    );
    expect(missed).toContain('<p class="action">Refill bottles</p><div class="carry">');
    expect(missed).toMatch(/<b>\d+<\/b> Synthetic gel/);
    expect(missed).toContain('<p class="cutoff late">Cutoff <b>07:10</b>');
    expect(missed).toContain('<span class="chip">Weather +4 %</span>');
    expect(missed).toContain('Your assumption: Cold start');
  });

  it('marks the water that does not fit in the bottles', () => {
    const over = file(
      cardFor(
        racePlan({
          nutrition: nutritionWith({
            targets: {
              carbohydrateGramsPerHour: null,
              fluidMillilitresPerHour: 3000,
              sodiumMilligramsPerHour: null,
            },
          }),
        }),
      ),
    );
    expect(over).toMatch(/<li class="over"><b>[\d.]+ L<\/b> water, over capacity<\/li>/);
    expect(file(cardFor(racePlan({ nutrition: nutritionWith() })))).not.toContain('over capacity');
  });

  it('says once that times count from the start', () => {
    const noStart = file(cardFor(racePlan({ stations: [station('Les Pins', 8000)] })));
    expect(noStart.match(/After the start · likely between/g)).toHaveLength(1);
    const withStart = file(
      cardFor(racePlan({ startTime: '07:00', stations: [station('Les Pins', 8000)] })),
    );
    expect(withStart).toContain('Start <b>07:00</b> · likely between');
    expect(withStart).not.toContain('After the start');
  });

  it('says the finish is not estimated yet and shows no likely range', () => {
    const noEstimate = file(
      cardFor(racePlan({ stations: [station('Les Pins', 8000)] }), { withEstimate: false }),
    );
    expect(noEstimate).toContain('<p class="finish missing">Not estimated yet</p>');
    expect(noEstimate).toContain('No finish estimate yet');
    expect(noEstimate).not.toContain('likely between');
  });

  it('leaves out an empty block', () => {
    const bare = file(cardFor(racePlan()));
    expect(bare).not.toContain('Keep in mind');
    expect(bare).not.toContain('Breakfast');
    expect(bare).not.toContain('During the race');
    expect(bare).not.toContain('Recovery');
    expect(bare).not.toContain('Food, per hour');
  });

  it('writes the food rates and one product per line', () => {
    const food = file(
      cardFor(
        racePlan({
          nutrition: nutritionWith({
            targets: {
              carbohydrateGramsPerHour: 60,
              fluidMillilitresPerHour: 500,
              sodiumMilligramsPerHour: null,
            },
          }),
        }),
      ),
    );
    expect(food).toContain('<dt>Carbohydrate</dt><dd>60 g</dd>');
    expect(food).not.toContain('<dt>Sodium</dt>');
    expect(food).toContain('<li><span>Synthetic gel</span><span>1 × every 30 min</span></li>');
  });

  it('names the file from the title without accents or leading dashes', () => {
    expect(raceCardFileName('Échappée Belle')).toBe('echappee-belle-race-card.html');
    expect(raceCardFileName('  !!Alpine Trail 42!! ')).toBe('alpine-trail-42-race-card.html');
    expect(raceCardFileName('山岳レース')).toBe('race-race-card.html');
    expect(raceCardFileName('')).toBe('race-race-card.html');
  });
});

describe('race card effort and weather', () => {
  const planWith = (values: Record<string, unknown>) =>
    racePlan({ startTime: '07:00', stations: [station('Les Pins', 8000)], ...values });
  const cardWithEffortAndWeather = (plan: RacePlan) => {
    const raceDay = stationArrivals(
      adjustedEstimate(estimate, {
        effortPercent: plan.effortPercent,
        weatherPercent: plan.weatherPercent,
      }),
      sections,
      plan,
    );
    return raceCardContent({
      racePlan: plan,
      course,
      raceDay,
      carry: null,
      products: [gel],
      units: 'metric',
    });
  };

  it('shows the assumption chips and the note on the card and in the downloaded file', () => {
    const card = cardWithEffortAndWeather(
      planWith({ effortPercent: 8, weatherPercent: 6, weatherNote: 'Hot afternoon' }),
    );
    expect(card.assumption).toEqual({
      chips: ['Weather +6 %', 'Effort +8 %'],
      note: 'Your assumption: Hot afternoon',
    });
    const html = file(card);
    expect(html).toContain('<span class="chip">Weather +6 %</span>');
    expect(html).toContain('<span class="chip">Effort +8 %</span>');
    expect(html).toContain('Your assumption: Hot afternoon');
  });

  it('shows a negative effort with its sign and leaves out a zero weather', () => {
    expect(cardWithEffortAndWeather(planWith({ effortPercent: -5 })).assumption).toEqual({
      chips: ['Effort -5 %'],
      note: 'Your assumption',
    });
  });

  it('shows no assumption when both are 0, even with a note', () => {
    const card = cardWithEffortAndWeather(planWith({ weatherNote: 'Hot afternoon' }));
    expect(card.assumption).toBeNull();
    const html = file(card);
    expect(html).not.toContain('Your assumption');
    expect(html).not.toContain('Hot afternoon');
  });

  it('moves the expected finish with the effort and leaves a plan at 0 untouched', () => {
    const untouched = cardWithEffortAndWeather(planWith({}));
    expect(untouched.expectedFinish).toBe(cardFor(planWith({})).expectedFinish);
    expect(cardWithEffortAndWeather(planWith({ effortPercent: 10 })).expectedFinish).not.toBe(
      untouched.expectedFinish,
    );
  });
});
