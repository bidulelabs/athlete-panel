import type { RacePacingSnapshot } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { savedPlan } from './pacing-service';
import { requireRace } from './service';
import { removeReviewPacing, writeReviewPacing } from './review-pacing-repository';

/**
 * Freeze the pacing plan a race review will be read against, in the transaction that creates
 * the review. Called on every review start: a race with a plan gets the plan saved at that
 * moment, and a race without one gets its row removed. The row therefore always belongs to
 * the review in force, and nothing edited afterwards — setup, objective, course or forecast
 * — can change what the review says was planned.
 * [ADR 070](../../docs/decisions/070-frozen-pacing-review.md)
 */
export async function freezeReviewPacing(raceId: string, reviewId: string, tx: Transaction) {
  const race = await requireRace(raceId, tx);
  if (race.raceType !== 'cycling') return null;
  const { plan, weather, revision, courseMeters } = await savedPlan(race, tx);
  if (!plan) {
    await removeReviewPacing(raceId, tx);
    return null;
  }
  const snapshot: RacePacingSnapshot = {
    reviewId,
    frozenAt: new Date().toISOString(),
    courseRevision: revision,
    courseMeters,
    plan,
    forecast: weather && {
      provider: weather.reading.provider,
      readAt: weather.reading.readAt,
      prediction: weather.prediction,
      sectionsCovered: weather.sections.length,
    },
  };
  await writeReviewPacing(raceId, snapshot, tx);
  return snapshot;
}

/**
 * Whether the plan saved now still asks for what the frozen plan asked for. Compared on what
 * the comparison actually reads — the section targets, their planned seconds, the model and
 * the whole-plan figures — rather than on every explanatory sentence, which can change
 * wording without changing a target.
 */
export function planChangedSince(
  frozen: RacePacingSnapshot['plan'],
  current: RacePacingSnapshot['plan'] | null,
): boolean {
  if (!current) return true;
  // Every field is listed in a fixed order, the nested ones included. The frozen plan comes
  // back through `jsonb` and a schema parse while the plan saved now comes straight from the
  // solver, so the two carry the same figures under keys in a different order: comparing the
  // stringified objects without flattening them first reported every plan as changed, and
  // the screen warned that a plan nobody had touched had moved.
  const range = (watts: { low: number; high: number } | null) =>
    watts === null ? null : [watts.low, watts.high];
  const shape = (plan: RacePacingSnapshot['plan']) => [
    plan.objective,
    plan.arriveBySeconds,
    plan.seconds,
    plan.averageWatts,
    plan.lowestWorkCapacityJoules,
    [
      plan.model.criticalPowerWatts,
      plan.model.workCapacityJoules,
      plan.model.fadePerHour,
      plan.model.fadeSource,
      plan.model.source,
    ],
    plan.sections.map((section) => [
      section.id,
      range(section.targetWatts),
      section.seconds,
      section.lowestWorkCapacityJoules,
    ]),
  ];
  return JSON.stringify(shape(frozen)) !== JSON.stringify(shape(current));
}

/**
 * A review started well after the race froze a plan that may already have been edited. The
 * freeze is then still the record, but it guarantees nothing about what was ridden on, and
 * the screen says so rather than implying the plan is the one the athlete rode with.
 */
export const snapshotCameLate = (raceDate: string, frozenAt: string) =>
  Date.parse(frozenAt) - Date.parse(`${raceDate}T00:00:00.000Z`) > 2 * 86400_000;
