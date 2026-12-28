'use client';

import { useEffect, useState, type DragEvent, type RefObject } from 'react';
import type { Activity, CommandInput, Workout, WorkspaceState } from '@athlete-panel/contracts';
import { dateLabel, ReloadableRequestError, useWorkspace } from '@athlete-panel/ui';
import { mutate } from '../training/public/client';
import { effectiveDate } from '../training/public/shared';
import {
  linkActivityCommands,
  isCurrentSlot,
  scheduledWorkouts,
  workoutMoveCommands,
  type DropTarget,
} from './workout-move';

const workoutDragType = 'application/x-athlete-panel-workout';
const activityDragType = 'application/x-athlete-panel-activity';

export type LinkTarget = {
  date: string;
  workout: Workout;
  activity: Activity;
  hovered: 'workout' | 'activity';
  /** The link alone, or the move onto the recorded day followed by it, or the reason it is refused. */
  commands: CommandInput[] | string;
};

/** A dragged workout keeps the pickup snapshot, so its move carries the revisions seen at pickup. */
function linkTargetAt(
  event: DragEvent,
  date: string,
  data: WorkspaceState,
  draggedWorkout: Workout | undefined,
  draggedActivity: Activity | undefined,
): LinkTarget | null {
  const hit = event.target instanceof Element ? event.target : null;
  const activityId = hit?.closest<HTMLElement>('[data-unlinked-activity]')?.dataset
    .unlinkedActivity;
  const workoutId = hit?.closest<HTMLElement>('[data-scheduled-workout]')?.dataset.scheduledWorkout;
  const workout = draggedWorkout ?? data.workouts.find((item) => item.id === workoutId);
  const activity = draggedActivity ?? data.activities.find((item) => item.id === activityId);
  if (!workout || !activity || (draggedWorkout && !activityId) || (draggedActivity && !workoutId))
    return null;
  const hovered = draggedWorkout ? 'activity' : 'workout';
  return {
    date,
    workout,
    activity,
    hovered,
    commands: linkActivityCommands(data, workout, activity, hovered === 'activity'),
  };
}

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
  const [activityPickup, setActivityPickup] = useState<Activity | null>(null);
  const [linkTarget, setLinkTarget] = useState<LinkTarget | null>(null);
  const [manualLogToReplace, setManualLogToReplace] = useState<LinkTarget | null>(null);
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
    event.dataTransfer.effectAllowed = 'linkMove';
    event.dataTransfer.setData(workoutDragType, workout.id);
    setAnnouncement('');
    setTarget(null);
    setPickup({ workout, snapshot: data });
  }

  function startActivity(event: DragEvent, activity: Activity) {
    if (!enabled) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = 'link';
    event.dataTransfer.setData(activityDragType, activity.id);
    setAnnouncement('');
    setLinkTarget(null);
    setActivityPickup(activity);
  }

  function over(event: DragEvent, date: string, unavailable: boolean) {
    const types = event.dataTransfer.types;
    const draggedWorkout = types.includes(workoutDragType) ? active?.workout : undefined;
    const draggedActivity =
      desktopPointer && types.includes(activityDragType)
        ? (activityPickup ?? undefined)
        : undefined;
    if (!draggedWorkout && !draggedActivity) return;
    const nextLinkTarget = linkTargetAt(
      event,
      date,
      draggedWorkout ? (active?.snapshot ?? data) : data,
      draggedWorkout,
      draggedActivity,
    );
    setLinkTarget((last) =>
      last?.workout === nextLinkTarget?.workout && last?.activity === nextLinkTarget?.activity
        ? last
        : nextLinkTarget,
    );
    if (nextLinkTarget || draggedActivity) {
      const linkable = nextLinkTarget && typeof nextLinkTarget.commands !== 'string';
      if (linkable) event.preventDefault();
      event.dataTransfer.dropEffect = linkable ? 'link' : 'none';
      setTarget(null);
      return;
    }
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
    setActivityPickup(null);
    setLinkTarget(null);
  }

  function dropAsLink(event: DragEvent, date: string) {
    const draggedWorkout =
      active && event.dataTransfer.getData(workoutDragType) === active.workout.id
        ? active.workout
        : undefined;
    const draggedActivity =
      activityPickup && event.dataTransfer.getData(activityDragType) === activityPickup.id
        ? activityPickup
        : undefined;
    if (!draggedActivity && !draggedWorkout) return false;
    const nextLinkTarget = linkTargetAt(
      event,
      date,
      draggedWorkout ? (active?.snapshot ?? data) : data,
      draggedWorkout,
      draggedActivity,
    );
    if (!nextLinkTarget && !draggedActivity) return false;
    end();
    if (!nextLinkTarget || typeof nextLinkTarget.commands === 'string') return true;
    event.preventDefault();
    if (nextLinkTarget.workout.completion) {
      setManualLogToReplace(nextLinkTarget);
      return true;
    }
    const { commands, activity, workout } = nextLinkTarget;
    const movedTo = commands.length > 1 ? activity.localDate : null;
    void backgroundSave.run(async () => {
      try {
        await mutate(request, commands);
      } catch (error) {
        const recovery = new ReloadableRequestError(
          error instanceof Error ? error.message : 'The activity could not be linked.',
          async () => {
            await backgroundSave.reload();
            backgroundSave.setError((current) => (current === recovery ? null : current));
          },
        );
        throw recovery;
      }
      setAnnouncement(
        `${activity.title || 'Activity'} is now linked to ${workout.title}.${
          movedTo ? ` ${workout.title} is now on ${dateLabel(movedTo)}.` : ''
        }`,
      );
    });
    return true;
  }

  function drop(event: DragEvent, date: string) {
    if (dropAsLink(event, date)) return;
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
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
      return;
    if (linkTarget?.date === date) setLinkTarget(null);
    if (target?.date === date) setTarget(null);
  }

  return {
    enabled,
    active: active?.workout,
    target: active ? target : null,
    linkTarget: active || activityPickup ? linkTarget : null,
    manualLogToReplace,
    keepManualLog: () => setManualLogToReplace(null),
    start,
    startActivity,
    over,
    leave,
    drop,
    end,
    announcement,
    error: backgroundSave.error,
  };
}
