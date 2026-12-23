import type { RacePlan } from '@athlete-panel/contracts';

export const nutritionIsWritten = (nutrition: RacePlan['nutrition']) =>
  Object.values(nutrition.targets).some((target) => target !== null) ||
  nutrition.schedule.length > 0 ||
  nutrition.cues.length > 0 ||
  [nutrition.daysBefore, nutrition.breakfast, nutrition.recovery].some((text) => text !== '');

export const strategyNeedsReview = (racePlan: RacePlan, courseId: string | null) =>
  (racePlan.briefing !== '' ||
    racePlan.pacing.length > 0 ||
    racePlan.assumptions.length > 0 ||
    racePlan.openQuestions.length > 0 ||
    racePlan.stations.length > 0 ||
    nutritionIsWritten(racePlan.nutrition)) &&
  (racePlan.writtenFor.courseId !== courseId ||
    (racePlan.writtenFor.target !== '' && racePlan.writtenFor.target !== racePlan.target));

export const raceCardHasContent = (racePlan: RacePlan) =>
  racePlan.stations.length > 0 ||
  nutritionIsWritten(racePlan.nutrition) ||
  racePlan.gear.length > 0;
