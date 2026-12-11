import { distance } from '@athlete-panel/ui';
import type { NutritionProduct, RaceAnalysis, RacePlan } from '@athlete-panel/contracts';
import { carriedItems, type carryPlan } from './carry';
import { courseProfile } from './course-profile';
import { everyMinutesText, findProduct, nutrients } from './nutrition';
import {
  arrivalBounds,
  arrivalRangeLabel,
  clockTime,
  cutoffMarginText,
  elevationLabel,
  finishTime,
  signedPercent,
} from './presentation';
import { nutritionIsWritten } from './race-plan-form';
import type { RaceDayTiming, StopArrival } from './race-day';

type Carry = ReturnType<typeof carryPlan>;

export type RaceCardStop = {
  marker: string;
  name: string;
  distanceLabel: string | null;
  time: string | null;
  action: string;
  notices: string[];
  carried: { amount: string; name: string }[];
  overCapacity: boolean;
  cutoff: { time: string; margin: string | null } | null;
  cutoffMissed: boolean;
  nextLeg: string | null;
};

const joinNonEmpty = (parts: readonly (string | null | false)[], separator: string) =>
  parts.filter(Boolean).join(separator);

export const raceCardHasContent = (racePlan: RacePlan) =>
  racePlan.stations.length > 0 ||
  nutritionIsWritten(racePlan.nutrition) ||
  racePlan.gear.length > 0;

const cutoffOf = (arrival: StopArrival) =>
  arrival.cutoffSeconds === null
    ? null
    : { time: clockTime(arrival.cutoffSeconds), margin: cutoffMarginText(arrival) };

function writtenForText(racePlan: RacePlan, course: RaceAnalysis['course']) {
  const { courseId, target } = racePlan.writtenFor;
  const courseText =
    courseId === null
      ? 'no course'
      : courseId === course?.id
        ? course.filename
        : 'an earlier course';
  return joinNonEmpty([`Written for ${courseText}`, target && `target ${target}`], ' · ');
}

function foodRates(nutrition: RacePlan['nutrition']) {
  return nutrients.flatMap(({ target, label, unit }) => {
    const value = nutrition.targets[target];
    return value === null ? [] : [{ label, value: `${value} ${unit}` }];
  });
}

function foodSchedule(nutrition: RacePlan['nutrition'], products: readonly NutritionProduct[]) {
  return nutrition.schedule.map((item) => ({
    name: findProduct(products, item.productId)?.name ?? 'Removed product',
    rate: `${item.servings} × ${everyMinutesText(item.everyMinutes).toLowerCase()}`,
  }));
}

function assumptionOf(racePlan: RacePlan) {
  const chips = [
    ...(racePlan.weatherPercent === 0 ? [] : [`Weather ${signedPercent(racePlan.weatherPercent)}`]),
    ...(racePlan.effortPercent === 0 ? [] : [`Effort ${signedPercent(racePlan.effortPercent)}`]),
  ];
  return chips.length === 0
    ? null
    : {
        chips,
        note: racePlan.weatherNote ? `Your assumption: ${racePlan.weatherNote}` : 'Your assumption',
      };
}

function cardWarning(hasEstimate: boolean, carry: Carry, scheduled: boolean) {
  if (!hasEstimate || !carry)
    return 'No finish estimate yet: arrival times and carry amounts are not shown.';
  if (carry.fluidPerHour === null)
    return 'Water to carry is unknown: no fluid target and no fluid in the food plan.';
  if (carry.carryCapacityMillilitres === null)
    return 'Carry capacity is unknown: water is not checked against it.';
  if (!scheduled) return 'No food plan yet: products to carry are not shown.';
  return null;
}

export function raceCardContent({
  racePlan,
  course,
  raceDay,
  carry,
  products,
  units,
}: {
  racePlan: RacePlan;
  course: RaceAnalysis['course'];
  raceDay: RaceDayTiming;
  carry: Carry;
  products: readonly NutritionProduct[];
  units: string;
}) {
  const { finish } = raceDay;
  const nextLegText = (meters: number) => {
    const leg = raceDay.legs.find((candidate) => candidate.fromMeters === meters);
    if (!leg) return null;
    const ascent =
      leg.ascentMeters === null ? [] : [`${elevationLabel(leg.ascentMeters, units)} up`];
    return [distance(leg.toMeters - leg.fromMeters, units), ...ascent].join(' · ');
  };
  const carriedAt = (meters: number) => {
    const legCarry = carry?.legs.find((candidate) => candidate.fromMeters === meters);
    return {
      carried: legCarry ? carriedItems(legCarry) : [],
      overCapacity: !!legCarry?.waterOverCapacity,
    };
  };
  const cutoffFields = (arrival: StopArrival) => ({
    cutoff: cutoffOf(arrival),
    cutoffMissed: arrival.cutoffMarginSeconds !== null && arrival.cutoffMarginSeconds < 0,
  });
  const startStop: RaceCardStop = {
    marker: 'S',
    name: 'Start',
    distanceLabel: null,
    time: racePlan.startTime || null,
    action: '',
    notices: [],
    ...carriedAt(0),
    cutoff: null,
    cutoffMissed: false,
    nextLeg: nextLegText(0),
  };
  const stationStops = raceDay.stations.map(
    ({ station, beyondCourse, ...arrival }, index): RaceCardStop => ({
      marker: String(index + 1),
      name: station.name,
      distanceLabel: distance(station.distanceMeters, units),
      time: beyondCourse ? null : (arrivalRangeLabel(arrival)?.range ?? null),
      action: station.action,
      notices: [
        ...(station.verified ? [] : ['Not confirmed']),
        ...(beyondCourse ? ['Beyond the course'] : []),
      ],
      ...(beyondCourse ? { carried: [], overCapacity: false } : carriedAt(station.distanceMeters)),
      ...cutoffFields(arrival),
      nextLeg: beyondCourse ? null : nextLegText(station.distanceMeters),
    }),
  );
  const finishStop: RaceCardStop = {
    marker: 'F',
    name: 'Finish',
    distanceLabel: finish.distanceMeters === null ? null : distance(finish.distanceMeters, units),
    time: null,
    action: '',
    notices: [],
    carried: [],
    overCapacity: false,
    ...cutoffFields(finish),
    nextLeg: null,
  };
  return {
    revision: racePlan.revision,
    writtenFor: writtenForText(racePlan, course),
    startTime: racePlan.startTime || null,
    expectedFinish: finish.timeOfDay
      ? clockTime(finish.timeOfDay.seconds)
      : finish.fromStart
        ? finishTime(finish.fromStart.seconds)
        : null,
    finishLikely: arrivalBounds(finish),
    timesFromStart: !!finish.fromStart && !finish.timeOfDay,
    assumption: assumptionOf(racePlan),
    warning: cardWarning(!!finish.fromStart, carry, racePlan.nutrition.schedule.length > 0),
    profile: course
      ? courseProfile({
          points: course.analysis.points,
          totalMeters: course.analysis.distanceMeters,
          ascentMeters: course.analysis.ascentMeters,
          stations: raceDay.stations.flatMap(({ station, beyondCourse }, index) =>
            beyondCourse
              ? []
              : [{ label: String(index + 1), distanceMeters: station.distanceMeters }],
          ),
          units,
        })
      : null,
    briefing: racePlan.briefing.trim(),
    breakfast: racePlan.nutrition.breakfast.trim(),
    stops: [startStop, ...stationStops, finishStop],
    cues: racePlan.nutrition.cues,
    foodRates: foodRates(racePlan.nutrition),
    foodSchedule: foodSchedule(racePlan.nutrition, products),
    recovery: racePlan.nutrition.recovery.trim(),
    gear: racePlan.gear,
  };
}

export type RaceCardContent = ReturnType<typeof raceCardContent>;
