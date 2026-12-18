'use client';

import type { Workout } from '@athlete-panel/contracts';
import { Button, ErrorMessage, requestId, useAction, useWorkspace } from '@athlete-panel/ui';
import { CircleCheck } from 'lucide-react';
import { todayInTimeZone } from './dates';
import { markCompletedCommand } from './mark-completed';
import './completion-state.css';

export function MarkCompletedButton({
  workout,
  onMarked,
  className,
  variant = 'outline',
  describedBy,
}: {
  workout: Workout;
  onMarked?: (marked: Workout) => void;
  className?: string;
  variant?: 'outline' | 'default';
  describedBy?: string;
}) {
  const { data, request, disconnected } = useWorkspace();
  const action = useAction();
  const command = markCompletedCommand(
    workout,
    data.plans,
    todayInTimeZone(data.profile?.timezone),
  );
  if (!command) return null;
  return (
    <>
      <Button
        variant={variant}
        className={className}
        aria-describedby={describedBy}
        disabled={action.busy || disconnected}
        onClick={() =>
          action.run(async () => {
            const result = await request('training', 'mutate', {
              commands: [command],
              idempotencyKey: requestId(),
            });
            const change = result.changes.find(
              (item) => item.id === workout.id && item.entity === 'workout',
            );
            if (change?.entity === 'workout' && change.after) onMarked?.(change.after);
          })
        }
      >
        <CircleCheck size={15} aria-hidden="true" />
        Mark completed
      </Button>
      <ErrorMessage error={action.error} />
    </>
  );
}
