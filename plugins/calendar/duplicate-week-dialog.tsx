'use client';

import { useMemo, useState } from 'react';
import {
  earliestAnchorDate,
  isCalendarAnchor,
  latestAnchorDate,
} from '@athlete-panel/ui/calendar-dates';
import {
  addDays,
  Button,
  ErrorMessage,
  Field,
  Input,
  Modal,
  requestId,
  useAction,
  useWorkspace,
  WorkspaceDraftForm,
} from '@athlete-panel/ui';
import { mutate } from '../training/public/client';
import { formatWeekRange } from './month-dates';
import { weekContaining, weekDuplicateCommands } from './week-duplicate';

const workoutCount = (count: number) => `${count} ${count === 1 ? 'workout' : 'workouts'}`;

export function DuplicateWeekDialog({
  sourceStart,
  sourceEnd,
  onClose,
}: {
  sourceStart: string;
  sourceEnd: string;
  onClose: () => void;
}) {
  const { data, request, disconnected, weekStartsOn, setFrom } = useWorkspace();
  const action = useAction();
  const nextWeekDate = sourceStart <= latestAnchorDate ? addDays(sourceStart, 7) : '';
  const [pickedDate, setPickedDate] = useState(isCalendarAnchor(nextWeekDate) ? nextWeekDate : '');
  const [duplicated, setDuplicated] = useState<{
    added: number;
    notPlaced: number;
    pickedDate: string;
    week: { start: string; end: string };
  } | null>(null);
  const targetWeek = weekContaining(pickedDate, weekStartsOn);
  const targetStart = targetWeek?.start;
  const sameWeek = targetStart === sourceStart;
  const duplicate = useMemo(
    () =>
      targetStart && !sameWeek
        ? weekDuplicateCommands(data, sourceStart, targetStart)
        : { commands: [], notPlaced: [] },
    [data, sourceStart, targetStart, sameWeek],
  );
  const idempotencyKey = useMemo(() => requestId(), [targetStart]);
  return (
    <Modal
      open
      onClose={onClose}
      title="Duplicate week"
      description={`Copy the workouts of ${formatWeekRange(sourceStart, sourceEnd)} to another week.`}
    >
      {duplicated ? (
        <div className="dialog-body">
          <p role="status">
            Duplicated {workoutCount(duplicated.added)} to{' '}
            {formatWeekRange(duplicated.week.start, duplicated.week.end)}.
            {duplicated.notPlaced > 0 &&
              ` ${workoutCount(duplicated.notPlaced)} could not be placed.`}
          </p>
          <div className="dialog-actions">
            <Button variant="outline" type="button" onClick={onClose}>
              Close
            </Button>
            <Button
              type="button"
              onClick={() => {
                setFrom(duplicated.pickedDate);
                onClose();
              }}
            >
              Show that week
            </Button>
          </div>
        </div>
      ) : (
        <WorkspaceDraftForm
          className="dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            if (!targetWeek) return;
            const { commands, notPlaced } = duplicate;
            void action.run(
              () => mutate(request, commands, idempotencyKey),
              () =>
                setDuplicated({
                  added: commands.length,
                  notPlaced: notPlaced.length,
                  pickedDate,
                  week: targetWeek,
                }),
            );
          }}
        >
          <Field label="Duplicate to the week of">
            <Input
              required
              type="date"
              min={earliestAnchorDate}
              max={latestAnchorDate}
              value={pickedDate}
              disabled={action.busy}
              onChange={(event) => setPickedDate(event.target.value)}
            />
          </Field>
          {!targetWeek && (
            <p role="status">
              Choose a date between {earliestAnchorDate} and {latestAnchorDate}.
            </p>
          )}
          {targetWeek && sameWeek && (
            <p role="status">Choose a different week from the one you are copying.</p>
          )}
          {targetWeek && !sameWeek && (
            <p role="status">
              {workoutCount(duplicate.commands.length)} will be added to{' '}
              {formatWeekRange(targetWeek.start, targetWeek.end)}.
            </p>
          )}
          {duplicate.notPlaced.length > 0 && (
            <div>
              <p>These cannot be placed in that week:</p>
              <ul>
                {duplicate.notPlaced.map((entry) => (
                  <li key={entry.id}>
                    {entry.title} ({entry.date}): {entry.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="form-footnote">
            Each workout lands on the same day of the week and stays in its plan. Logged results,
            linked activities, notes and events are not copied, and the workouts already in that
            week stay as they are. Undo it from Recent changes in Training plans.
          </p>
          <ErrorMessage error={action.error} />
          <div className="dialog-actions">
            <Button variant="outline" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={disconnected || action.busy || duplicate.commands.length === 0}
            >
              {action.busy ? 'Duplicating…' : 'Duplicate week'}
            </Button>
          </div>
        </WorkspaceDraftForm>
      )}
    </Modal>
  );
}
