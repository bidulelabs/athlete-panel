'use client';

import { useEffect, useState, type DragEvent, type RefObject } from 'react';
import type { Workout, WorkspaceState } from '@athlete-panel/contracts';
import { dateLabel, ReloadableRequestError, useWorkspace } from '@athlete-panel/ui';
import { mutate } from '../training/public/client';
import { effectiveDate } from '../training/public/shared';
import {
  isCurrentSlot,
  scheduledWorkouts,
  workoutMoveCommands,
  type DropTarget,
} from './workout-move';

const workoutDragType = 'application/x-athlete-panel-workout';

function targetAt(event: DragEvent, date: string): DropTarget {
  const hit = event.target instanceof Element ? event.target : null;
  const card = hit?.closest<HTMLElement>('[data-scheduled-workout]');
  if (card) {
    const { top, height } = card.getBoundingClientRect();
    return {
      date,
      anchorId: card.dataset.scheduledWorkout!,
      edge: event.clientY < top + height / 2 ? 'before' : 'after',
    };
  }
  // The visible gutter between two scheduled cards belongs to their shared insertion slot.
  if (hit?.classList.contains('calendar-day-content')) {
    let previousBottom: number | undefined;
    for (const next of hit.querySelectorAll<HTMLElement>('[data-scheduled-workout]')) {
      const bounds = next.getBoundingClientRect();
      if (event.clientY < bounds.top) {
        if (
          previousBottom !== undefined &&
          event.clientY >= previousBottom &&
          event.clientX >= bounds.left &&
          event.clientX < bounds.right
        )
          return { date, anchorId: next.dataset.scheduledWorkout!, edge: 'before' };
        break;
      }
      previousBottom = bounds.bottom;
    }
  }
  return { date, anchorId: null, edge: 'after' };
}

type Pickup = { workout: Workout; snapshot: WorkspaceState };
type MoveAfterRefresh = Pickup & {
  outcome: 'confirmed' | 'uncertain' | 'rejected';
  target: DropTarget;
  from: string;
  calendar: RefObject<HTMLElement | null>;
  focusAtDrop: Element | null;
};

class MoveRecovery extends ReloadableRequestError {
  constructor(
    readonly move: MoveAfterRefresh,
    reload: () => Promise<void>,
    rejection?: string,
  ) {
    super(
      rejection ??
        'The move could not be confirmed. Reload saved data to check the workout’s date and order.',
      reload,
      rejection,
    );
  }
}

function feedbackAfterRefresh(result: MoveAfterRefresh, data: WorkspaceState) {
  const workout = data.workouts.find((item) => item.id === result.workout.id);
  const date = workout && effectiveDate(workout, data.plans);
  if (result.outcome === 'rejected' || !workout || !date)
    return { message: 'Saved schedule reloaded.', focusId: null };
  const changed = workout.revision > result.workout.revision;
  const position = `${dateLabel(date)}, position ${workout.order}.`;
  if (result.outcome === 'confirmed') {
    // A confirmed write can still be waiting for a successful workspace read.
    if (!changed) return null;
    return { message: `${workout.title} is now on ${position}`, focusId: workout.id };
  }
  const atDrop =
    changed &&
    date === result.target.date &&
    isCurrentSlot(scheduledWorkouts(data, date), workout.id, result.target);
  return {
    message: `The saved schedule shows ${workout.title} on ${position}`,
    focusId: atDrop ? workout.id : null,
  };
}

function useDesktopPointer() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 761px) and (hover: hover) and (pointer: fine)');
    const update = () => setEnabled(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return enabled;
}

export function useWorkoutDrag(calendar: RefObject<HTMLElement | null>) {
  const { data, request, from, backgroundSave } = useWorkspace();
  const desktopPointer = useDesktopPointer();
  const [pickup, setPickup] = useState<Pickup | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const [result, setResult] = useState<MoveAfterRefresh | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const active = desktopPointer ? pickup : null;
  const enabled = desktopPointer && !backgroundSave.busy && !result && !backgroundSave.error;

  useEffect(() => {
    // A Calendar opened after the drop can finish the same recovery.
    if (backgroundSave.error instanceof MoveRecovery) {
      setResult(backgroundSave.error.move);
      return;
    }
    if (!result || backgroundSave.busy || backgroundSave.error || result.snapshot === data) return;
    const feedback = feedbackAfterRefresh(result, data);
    if (!feedback) return;
    setAnnouncement(feedback.message);
    const focused = document.activeElement;
    // Moving a card or dismissing its recovery button can leave focus on body.
    if (
      feedback.focusId &&
      calendar === result.calendar &&
      from === result.from &&
      (focused === result.focusAtDrop || focused === document.body)
    ) {
      calendar.current
        ?.querySelector<HTMLElement>(`[data-scheduled-workout="${feedback.focusId}"]`)
        ?.focus({ preventScroll: true });
    }
    setResult(null);
  }, [backgroundSave.busy, backgroundSave.error, calendar, data, from, result]);

  function start(event: DragEvent, workout: Workout) {
    if (!enabled || workout.completion) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(workoutDragType, workout.id);
    setAnnouncement('');
    setTarget(null);
    setPickup({ workout, snapshot: data });
  }

  function over(event: DragEvent, date: string, unavailable: boolean) {
    if (!active || !event.dataTransfer.types.includes(workoutDragType)) return;
    if (!unavailable) event.preventDefault();
    event.dataTransfer.dropEffect = unavailable ? 'none' : 'move';
    const next = targetAt(event, date);
    setTarget((last) =>
      last?.date === date && last.anchorId === next.anchorId && last.edge === next.edge
        ? last
        : next,
    );
  }

  function end() {
    setPickup(null);
    setTarget(null);
  }

  function drop(event: DragEvent, date: string) {
    if (!active || event.dataTransfer.getData(workoutDragType) !== active.workout.id) return;
    event.preventDefault();
    const position = targetAt(event, date);
    const { workout, snapshot } = active;
    const move = {
      ...active,
      target: position,
      from,
      calendar,
      focusAtDrop: document.activeElement,
    };
    end();
    void backgroundSave.run(async () => {
      try {
        const commands = workoutMoveCommands(snapshot, workout, position);
        if (!commands.length) return;
        await mutate(request, commands);
      } catch (error) {
        const rejection =
          error instanceof ReloadableRequestError
            ? error.rejectionReason
            : error instanceof Error
              ? error.message
              : 'The workout could not be moved.';
        const recovery = new MoveRecovery(
          { ...move, outcome: rejection === undefined ? 'uncertain' : 'rejected' },
          async () => {
            await backgroundSave.reload();
            backgroundSave.setError((current) => (current === recovery ? null : current));
          },
          rejection,
        );
        throw recovery;
      }
      if (calendar.current) setResult({ ...move, outcome: 'confirmed' });
    });
  }

  function leave(event: DragEvent, date: string) {
    if (
      target?.date !== date ||
      (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
    )
      return;
    setTarget(null);
  }

  return {
    enabled,
    active: active?.workout,
    target: active ? target : null,
    start,
    over,
    leave,
    drop,
    end,
    announcement,
    error: backgroundSave.error,
  };
}
