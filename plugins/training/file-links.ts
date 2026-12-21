import {
  strengthExerciseId,
  type FileEdit,
  type EntityChange,
  type Workout,
  type WorkspaceState,
  type AgentCommand,
  type Command,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { effectiveDate } from './dates';

type Link = Pick<FileEdit, 'fileId' | 'usage' | 'exerciseId'> & { exerciseName: string | null };
const same = (a: Link, b: Pick<Link, 'fileId' | 'usage' | 'exerciseId'>) =>
  a.fileId === b.fileId && a.exerciseId === b.exerciseId && a.usage === b.usage;

// Attachment-only edits must participate in normal revision checking and undo.
export function markFileChanges(
  initial: WorkspaceState,
  changes: EntityChange[],
  commands: (Command | AgentCommand)[],
  edits: FileEdit[],
) {
  if (!edits.length) return;
  assert(!isPublicDemo(), 'forbidden', 'Files are disabled in this demo.', 403);
  // A mixed batch still edits the scheduled workout, regardless of attachment order.
  const preparationIds = new Set(
    edits.filter((edit) => edit.usage === 'preparation').map((edit) => edit.workoutId),
  );
  for (const edit of edits) {
    const id = edit.workoutId;
    const checked = commands.some((c) =>
      edit.usage === 'log'
        ? c.action === 'workout.complete' && c.id === id
        : (c.action === 'workout.update' && c.id === id) ||
          (c.action === 'workout.create' && c.values.id === id),
    );
    assert(checked, 'invalid_target', 'Save the workout with its attachments.');
    let change = changes.find((c) => c.entity === 'workout' && c.id === id);
    if (!change) {
      const before = initial.workouts.find((w) => w.id === id);
      assert(before, 'not_found', 'Workout unavailable.', 404);
      const date =
        before.completion && !preparationIds.has(id)
          ? before.completion.performedDate
          : effectiveDate(before, initial.plans);
      change = {
        entity: 'workout',
        id,
        before,
        after: { ...before, revision: before.revision + 1 },
        beforeEffectiveDate: date,
        afterEffectiveDate: date,
      };
      changes.push(change);
    }
    const w = change.after as Workout | null;
    assert(w && w.kind !== 'rest', 'invalid_target', 'Choose a workout.');

    if (!edit.remove) applyLinkEdits([], w, [edit]);
    if (edit.exerciseId && w.exercises)
      w.exercises = w.exercises.map((row, index) => ({
        ...row,
        id: strengthExerciseId(row, index),
      }));
  }
}
async function readLinks(tx: Transaction, ids: string[]) {
  const byId = new Map<string, Link[]>();
  if (!ids.length) return byId;
  const rows = await tx<
    (Link & { workoutId: string })[]
  >`select workout_id as "workoutId", file_id as "fileId", exercise_id as "exerciseId", exercise_name as "exerciseName",usage from training.workout_files where workout_id=any(${ids}::text[]) order by file_id,exercise_id,usage`;
  for (const { workoutId, ...link } of rows) {
    const list = byId.get(workoutId) ?? [];
    list.push(link);
    byId.set(workoutId, list);
  }
  return byId;
}
function retained(links: Link[], workout: Workout | null) {
  if (!workout || workout.kind === 'rest') return [];
  const names = new Map(
    (workout.exercises ?? []).map((e, i) => [strengthExerciseId(e, i), e.name]),
  );
  return links.flatMap((link) => {
    if (link.usage === 'log') return workout.completion ? [link] : [];
    if (link.exerciseId == null) return [link];
    const name = names.get(link.exerciseId);
    return name ? [{ ...link, exerciseName: name }] : [];
  });
}
async function replaceLinks(
  tx: Transaction,
  changeId: string,
  id: string,
  before: Link[],
  next: Link[],
) {
  if (JSON.stringify(before) === JSON.stringify(next)) return;
  await tx`insert into training.file_history(change_id,workout_id,previous_links) values(${changeId},${id},${tx.json(before)})`;
  await tx`delete from training.workout_files where workout_id=${id}`;
  if (next.length)
    await tx`insert into training.workout_files ${tx(next.map((l) => ({ workout_id: id, file_id: l.fileId, exercise_id: l.exerciseId, exercise_name: l.exerciseName, usage: l.usage })))}`;
}
function protectLoggedRows(prior: Workout | null, after: Workout | null, next: Link[]) {
  // A deleted exercise may still have a photo as its only recorded result.
  // Reusing its ID for a different exercise would silently move the photo.

  if (prior && after && next.some((l) => l.usage === 'log' && l.exerciseId)) {
    const previousRows = new Set(prior.exercises?.map(strengthExerciseId));
    const rows = new Set(after.exercises?.map(strengthExerciseId));
    assert(
      !next.some(
        (l) =>
          l.usage === 'log' &&
          l.exerciseId &&
          !previousRows.has(l.exerciseId) &&
          rows.has(l.exerciseId),
      ),
      'invalid_target',
      'A removed exercise still has workout log files. Use a new exercise ID.',
      409,
    );
  }
}

function applyLinkEdits(next: Link[], after: Workout | null, edits: FileEdit[]) {
  for (const edit of edits) {
    const index = next.findIndex((l) => same(l, edit));
    if (edit.remove) {
      if (index >= 0) next.splice(index, 1);
      continue;
    }
    assert(
      after && (edit.usage !== 'log' || after.completion),
      'invalid_target',
      'Save the workout log first.',
    );
    const exercise = after.exercises?.find(
      (row, i) => strengthExerciseId(row, i) === edit.exerciseId,
    );
    assert(
      !edit.exerciseId || exercise,
      'invalid_target',
      'This exercise changed. Check the attached file.',
      409,
    );
    if (index < 0)
      next.push({
        fileId: edit.fileId,
        exerciseId: edit.exerciseId,
        usage: edit.usage,
        exerciseName: exercise?.name ?? null,
      });
  }
}

// Copies inherit the original preparation links before any edits in this batch.
// Keep the simulation and the actual write on the same path, including copies of copies.
function baseLinks(id: string, copies: ReadonlyMap<string, string>, before: Map<string, Link[]>) {
  let source = id;
  while (copies.has(source)) source = copies.get(source)!;
  const links = before.get(source) ?? [];
  return source === id ? links : links.filter((l) => l.usage === 'preparation');
}

export function inheritedFileUses(
  links: (Link & { workoutId: string })[],
  changes: EntityChange[],
  copies: ReadonlyMap<string, string>,
) {
  const uses = new Map<string, number>();
  if (!copies.size) return uses;
  const before = new Map<string, Link[]>();
  for (const link of links) {
    const list = before.get(link.workoutId) ?? [];
    list.push(link);
    before.set(link.workoutId, list);
  }
  for (const change of changes) {
    if (change.entity !== 'workout' || !copies.has(change.id)) continue;
    const inherited = retained(
      baseLinks(change.id, copies, before),
      change.after as Workout | null,
    );
    for (const link of inherited) uses.set(link.fileId, (uses.get(link.fileId) ?? 0) + 1);
  }
  return uses;
}

export type WorkoutFileChanges = {
  workoutCopies?: Map<string, string>;
  fileEdits?: FileEdit[];
};

// Reconcile existing links even if the caller made no explicit file edits.
export async function syncFileLinks(
  tx: Transaction,
  changeId: string,
  changes: EntityChange[],
  {
    workoutCopies: copies = new Map<string, string>(),
    fileEdits: edits = [],
  }: WorkoutFileChanges = {},
) {
  const workouts = changes.filter((c) => c.entity === 'workout');
  if (!workouts.length || isPublicDemo()) return;
  const before = await readLinks(tx, [...workouts.map((c) => c.id), ...copies.values()]);
  const additions = edits.filter((e) => !e.remove).map((e) => e.fileId);
  if (additions.length) {
    const available =
      await tx`select id from training.files where not archived and id=any(${additions}::uuid[]) for share`;
    assert(
      available.length === new Set(additions).size,
      'unavailable_file',
      'Restore archived files or choose another file.',
      409,
    );
  }
  for (const change of workouts) {
    const { id } = change;
    const after = change.after as Workout | null;
    const previous = before.get(id) ?? [];
    const next = retained(baseLinks(id, copies, before), after);
    protectLoggedRows(change.before as Workout | null, after, next);
    applyLinkEdits(
      next,
      after,
      edits.filter((e) => e.workoutId === id),
    );
    await replaceLinks(tx, changeId, id, previous, next);
  }
}
export async function undoFileLinks(tx: Transaction, previousId: string, undoId: string) {
  const rows = await tx<
    { workout_id: string; previous_links: Link[] }[]
  >`select workout_id,previous_links from training.file_history where change_id=${previousId}`;
  if (!rows.length) return;
  const ids = new Set(rows.flatMap((r) => r.previous_links.map((l) => l.fileId)));
  const files = await tx`select id from training.files where id=any(${[...ids]}::uuid[])`;
  assert(
    files.length === ids.size,
    'undo_conflict',
    'A required workout file was permanently deleted. Nothing was restored.',
    409,
  );
  const current = await readLinks(
    tx,
    rows.map((r) => r.workout_id),
  );
  for (const row of rows)
    await replaceLinks(
      tx,
      undoId,
      row.workout_id,
      current.get(row.workout_id) ?? [],
      row.previous_links,
    );
}
