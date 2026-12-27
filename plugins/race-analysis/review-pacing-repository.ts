import { racePacingSnapshotSchema, type RacePacingSnapshot } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';

type SnapshotRow = {
  review_id: string;
  frozen_at: Date | string;
  course_revision: number;
  course_meters: number;
  plan: unknown;
  forecast: unknown;
};

const asInstant = (value: Date | string) =>
  typeof value === 'string' ? new Date(value).toISOString() : value.toISOString();

/**
 * The pacing plan frozen for a race's review, or null when none was frozen for *this*
 * review — none was frozen at all, the review was started before this existed, the race had
 * no plan to freeze, or the row belongs to a review that has since been replaced.
 *
 * The review id is required, not an optional narrowing. A review deleted and created again
 * through Training's own mutation never reaches this plugin, so the row it left behind
 * would otherwise be read as the replacement's frozen plan: the wrong targets, dated before
 * the review that is supposed to own them.
 */
export async function readReviewPacing(
  raceId: string,
  reviewId: string,
  tx: Transaction,
): Promise<RacePacingSnapshot | null> {
  const [row] = await tx<
    SnapshotRow[]
  >`select review_id,frozen_at,course_revision,course_meters,plan,forecast
    from race_analysis.review_pacing where race_id=${raceId} and review_id=${reviewId}`;
  if (!row) return null;
  return racePacingSnapshotSchema.parse({
    reviewId: row.review_id,
    frozenAt: asInstant(row.frozen_at),
    courseRevision: Number(row.course_revision),
    courseMeters: Number(row.course_meters),
    plan: row.plan,
    forecast: row.forecast ?? null,
  });
}

/** Freeze the plan for a review. Starting the review again freezes it again. */
export async function writeReviewPacing(
  raceId: string,
  snapshot: RacePacingSnapshot,
  tx: Transaction,
) {
  await tx`insert into race_analysis.review_pacing(race_id,review_id,frozen_at,course_revision,course_meters,plan,forecast)
    values(${raceId},${snapshot.reviewId},${snapshot.frozenAt},${snapshot.courseRevision},${snapshot.courseMeters},${tx.json(snapshot.plan as never)},${snapshot.forecast === null ? null : tx.json(snapshot.forecast as never)})
    on conflict(race_id) do update set review_id=excluded.review_id,frozen_at=excluded.frozen_at,
      course_revision=excluded.course_revision,course_meters=excluded.course_meters,
      plan=excluded.plan,forecast=excluded.forecast`;
}

export async function removeReviewPacing(raceId: string, tx: Transaction) {
  await tx`delete from race_analysis.review_pacing where race_id=${raceId}`;
}
