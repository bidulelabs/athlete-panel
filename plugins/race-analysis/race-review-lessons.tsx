'use client';

import { intervalLabel, intervalPath } from '@athlete-panel/contracts';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  Badge,
  Button,
  ErrorMessage,
  Field,
  Modal,
  NativeSelect,
  ReloadableRequestError,
  Textarea,
  useAction,
} from '@athlete-panel/ui';
import {
  raceReviewLessonLimit as lessonLimit,
  type CommandInput,
  type RaceReview,
} from '@athlete-panel/contracts';
import { DialogActions } from './race-day-dialogs';
import { changedLessons, type Lesson } from './race-review-form';

export const kindLabels = { repeat: 'Repeat', change: 'Change' } as const;

type LessonDialogState = { openedLessons: Lesson[]; lesson: Lesson | null };

function LessonDialog({
  state,
  onSave,
  onClose,
}: {
  state: LessonDialogState;
  onSave: (opened: Lesson[], edited: Lesson[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const action = useAction();
  const { openedLessons, lesson } = state;
  return (
    <Modal
      open
      onClose={() => !action.busy && onClose()}
      title={lesson ? 'Edit lesson' : 'Add lesson'}
      description="One thing to do again, or to do differently, on the next race."
      className="race-dialog"
    >
      <form
        className="dialog-body race-form"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const written = {
            id: lesson?.id ?? crypto.randomUUID(),
            ...(lesson?.evidence && { evidence: lesson.evidence }),
            kind: String(form.get('kind')) as Lesson['kind'],
            text: String(form.get('text')).trim(),
          };
          void action.run(async () => {
            if (written.text === '')
              throw new Error('Write the lesson, or use Delete to remove it.');
            await onSave(
              openedLessons,
              lesson
                ? openedLessons.map((opened) => (opened.id === lesson.id ? written : opened))
                : [...openedLessons, written],
            );
          }, onClose);
        }}
      >
        <Field label="Kind">
          <NativeSelect name="kind" defaultValue={lesson?.kind ?? 'repeat'} disabled={action.busy}>
            <option value="repeat">Repeat: keep doing this</option>
            <option value="change">Change: do this differently</option>
          </NativeSelect>
        </Field>
        <Field label="Lesson">
          <Textarea
            name="text"
            required
            maxLength={500}
            defaultValue={lesson?.text ?? ''}
            readOnly={action.busy}
          />
        </Field>
        <DialogActions action={action} onClose={onClose} submitLabel="Save lesson" />
      </form>
    </Modal>
  );
}

export function RaceLessons({
  review,
  refresh,
  onSave,
}: {
  review: RaceReview;
  refresh: () => Promise<unknown>;
  onSave: (command: CommandInput) => Promise<unknown>;
}) {
  const action = useAction();
  const [dialog, setDialog] = useState<LessonDialogState | null>(null);
  const saveLessons = async (opened: Lesson[], edited: Lesson[]) => {
    const change = changedLessons(opened, edited, review.lessons);
    if ('conflict' in change)
      throw new ReloadableRequestError(
        `${change.conflict} Use Reload saved data to review the saved version.`,
        async () => void (await refresh()),
      );
    if (JSON.stringify(change.lessons) === JSON.stringify(review.lessons)) return;
    await onSave({
      action: 'raceReview.update',
      id: review.id,
      expectedRevision: review.revision,
      values: { lessons: change.lessons },
    });
  };
  return (
    <section className="race-lessons" aria-labelledby="race-lessons-title">
      <div className="race-section-heading">
        <div>
          <h2 id="race-lessons-title">Lessons for the next race</h2>
          <p className="race-hint">
            Assistants see them only on a connection where you allowed race lessons.
          </p>
        </div>
        <Button
          variant="outline"
          disabled={review.lessons.length >= lessonLimit}
          onClick={() => setDialog({ openedLessons: review.lessons, lesson: null })}
        >
          <Plus size={15} />
          Add lesson
        </Button>
      </div>
      {review.lessons.length === 0 ? (
        <p className="race-hint">No lesson yet.</p>
      ) : (
        <ul>
          {review.lessons.map((lesson) => (
            <li key={lesson.id}>
              <Badge variant={lesson.kind === 'repeat' ? 'secondary' : 'outline'}>
                {kindLabels[lesson.kind]}
              </Badge>
              <p>
                {lesson.text}
                {lesson.evidence && (
                  <>
                    <br />
                    <a href={intervalPath(review.eventId, lesson.evidence)}>
                      {intervalLabel(lesson.evidence)}
                    </a>
                  </>
                )}
              </p>
              <NativeSelect
                aria-label={`Actions for the ${kindLabels[lesson.kind].toLowerCase()} lesson: ${lesson.text.slice(0, 40)}`}
                value=""
                disabled={action.busy}
                onChange={(event) => {
                  if (event.target.value === 'edit')
                    setDialog({ openedLessons: review.lessons, lesson });
                  if (event.target.value === 'delete')
                    void action.run(() =>
                      saveLessons(
                        review.lessons,
                        review.lessons.filter((other) => other.id !== lesson.id),
                      ),
                    );
                }}
              >
                <option value="">Actions</option>
                <option value="edit">Edit</option>
                <option value="delete">Delete</option>
              </NativeSelect>
            </li>
          ))}
        </ul>
      )}
      <ErrorMessage error={action.error} />
      {dialog && (
        <LessonDialog state={dialog} onSave={saveLessons} onClose={() => setDialog(null)} />
      )}
    </section>
  );
}
