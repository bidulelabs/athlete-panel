'use client';

import { useEffect, useState, type DragEvent, type RefObject } from 'react';
import type { Workout, WorkspaceState } from '@athlete-panel/contracts';
import { dateLabel, ReloadableRequestError, useWorkspace } from '@athlete-panel/ui';
import { mutate } from '../training/public/client';
import { effectiveDate } from '../training/public/shared';
import { workoutMoveCommands, type DropTarget } from './workout-move';

const workoutDragType = 'application/x-athlete-panel-workout';

function targetAt(event: DragEvent, date: string): DropTarget {
  const card =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-scheduled-workout]')
      : null;
  if (!card) return { date, anchorId: null, edge: 'after' };
  const { top, height } = card.getBoundingClientRect();
  return {
    date,
    anchorId: card.dataset.scheduledWorkout!,
    edge: event.clientY < top + height / 2 ? 'before' : 'after',
  };
}

type Pickup = { workout: Workout; snapshot: WorkspaceState };
type FocusAfterRefresh = {
  id: string;
  revision: number;
  snapshot: WorkspaceState;
  from: string;
  focusAtDrop: Element | null;
};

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
  const [saved, setSaved] = useState<FocusAfterRefresh | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const active = desktopPointer ? pickup : null;
  const enabled = desktopPointer && !backgroundSave.busy && !saved && !backgroundSave.error;

  // A committed mutation can be followed by a failed read. Wait for saved workspace data.
  useEffect(() => {
    if (!saved || backgroundSave.busy || backgroundSave.error || saved.snapshot === data) return;
    const workout = data.workouts.find((item) => item.id === saved.id);
    if (workout && workout.revision < saved.revision) return;
    const date = workout && effectiveDate(workout, data.plans);
    if (workout && date) {
      const focused = document.activeElement;
      // Moving the card between days can detach the focused button and leave focus on body.
      if (from === saved.from && (focused === saved.focusAtDrop || focused === document.body)) {
        calendar.current
          ?.querySelector<HTMLElement>(`[data-scheduled-workout="${workout.id}"]`)
          ?.focus({ preventScroll: true });
      }
      setAnnouncement(`${workout.title} is now on ${dateLabel(date)}, position ${workout.order}.`);
    }
    setSaved(null);
  }, [backgroundSave.busy, backgroundSave.error, calendar, data, from, saved]);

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
      id: workout.id,
      revision: workout.revision,
      snapshot,
      from,
      focusAtDrop: document.activeElement,
    };
    end();
    void backgroundSave.run(async () => {
      try {
        const commands = workoutMoveCommands(snapshot, workout, position);
        if (!commands.length) return;
        await mutate(request, commands);
      } catch (error) {
        const message =
          error instanceof ReloadableRequestError
            ? 'The move could not be confirmed. Reload saved data to check the workout’s date and order.'
            : error instanceof Error
              ? error.message
              : 'The workout could not be moved.';
        const recovery = new ReloadableRequestError(message, async () => {
          await backgroundSave.reload();
          backgroundSave.setError((current) => (current === recovery ? null : current));
        });
        if (calendar.current) setSaved(move);
        throw recovery;
      }
      if (calendar.current) setSaved({ ...move, revision: workout.revision + 1 });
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
