import type { Workout } from '@athlete-panel/contracts';
import {
  Button,
  Modal,
  ErrorMessage,
  useAction,
  useWorkspace,
  useConfirm,
  dateLabel,
} from '@athlete-panel/ui';
import { ArrowRight, Plus } from 'lucide-react';
import { useState, useRef } from 'react';
import { addDays } from './dates';
import { mutate } from './editors';
import type { PlanWeek } from './plan-volume';
import {
  SessionFocus,
  SessionStatus,
  SessionStats,
  SessionIcon,
  type SessionEditor,
} from './plan-session';

type Day = PlanWeek['days'][number];
const dayLabel = ({ day, date }: Pick<Day, 'day' | 'date'>) =>
  date ? dateLabel(date, { weekday: 'short', day: 'numeric' }) : `Day ${day}`;

export function PlanSchedule({
  week,
  current,
  selected,
  onPick,
  today,
  expanded,
  onExpand,
  onEditor,
  onInspect,
}: {
  week: PlanWeek;
  current: Day;
  selected?: Workout;
  onPick: (day: number, id?: string) => void;
  today: string;
  expanded: boolean;
  onExpand: () => void;
  onEditor: (editor: SessionEditor) => void;
  onInspect: (id: string) => void;
}) {
  const { request, isMobile, disconnected } = useWorkspace();
  const confirm = useConfirm();
  const action = useAction();
  const [moving, setMoving] = useState<Workout>();
  const dragged = useRef<Workout | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState<number | null>(null);
  const add = (day: Day) => (
    <Button
      variant="ghost"
      aria-label={`Add workout on ${dayLabel(day)}`}
      onClick={() => onEditor({ kind: 'add', day: day.day })}
    >
      <Plus size={16} />
    </Button>
  );
  async function move(target: Pick<Day, 'day' | 'date'>, w = dragged.current) {
    setOver(null);
    dragged.current = null;
    if (
      !w ||
      w.schedule.kind !== 'plan' ||
      w.schedule.day === target.day ||
      w.completion ||
      disconnected ||
      action.busy
    )
      return;
    const schedule = { ...w.schedule, day: target.day };
    if (
      await confirm(
        `Move “${w.title}” to ${target.date ? dateLabel(target.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : dayLabel(target)}?`,
        'Move workout',
      )
    ) {
      void action.run(async () => {
        await mutate(request, [
          {
            action: 'workout.update',
            id: w.id,
            expectedRevision: w.revision,
            values: { schedule },
          },
        ]);
        setMoving(undefined);
        onPick(target.day, w.id);
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>('.plan-workspace .schedule-item[aria-pressed=true]')
            ?.focus(),
        );
      });
    }
  }
  function item(day: Day, w: Workout) {
    return (
      <Button
        key={w.id}
        variant="unstyled"
        className="schedule-item"
        data-status={w.completion?.status ?? w.kind}
        aria-pressed={selected?.id === w.id}
        draggable={expanded && !isMobile && !w.completion && !disconnected && !action.busy}
        onDragStart={(event) => {
          dragged.current = w;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', w.title);
        }}
        onDragEnd={() => {
          dragged.current = null;
          setOver(null);
        }}
        onClick={() => {
          onPick(day.day, w.id);
          if (isMobile && !expanded) panel.current?.scrollIntoView({ block: 'nearest' });
        }}
      >
        <SessionIcon workout={w} />
        <span>
          <strong>{w.title}</strong>
          <small>
            <SessionStats workout={w} />
          </small>
        </span>
        <SessionStatus workout={w} />
      </Button>
    );
  }
  return (
    <div className={expanded ? 'weekly-schedule' : 'season-split agenda'}>
      <section>
        {!expanded && (
          <header className="season-line">
            <h2>Schedule</h2>
            <Button variant="ghost" onClick={onExpand}>
              Open week <ArrowRight size={14} />
            </Button>
          </header>
        )}
        {expanded && isMobile ? (
          <>
            <div className="day-picker">
              {week.days.map((d) => (
                <Button
                  variant="unstyled"
                  key={d.day}
                  aria-pressed={d === current}
                  onClick={() => onPick(d.day)}
                >
                  {d.date ? dateLabel(d.date, { weekday: 'narrow' }) : 'Day'}
                  <strong>{d.date ? Number(d.date.slice(-2)) : d.day}</strong>
                  <i
                    data-filled={!!d.workouts.length}
                    data-done={d.workouts.some((w) => w.completion?.status === 'completed')}
                  />
                </Button>
              ))}
            </div>
            <header className="season-line">
              <h3>{dayLabel(current)}</h3>
              {add(current)}
            </header>
            {current.workouts.map((w) => item(current, w))}
          </>
        ) : (
          <div className="schedule-days">
            {week.days.map((d) => (
              <div
                key={d.day}
                className="schedule-day"
                data-drag={over === d.day || undefined}
                onDragOver={(event) => {
                  if (dragged.current) {
                    event.preventDefault();
                    setOver(d.day);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  void move(d);
                }}
              >
                <header data-today={d.date === today || undefined}>
                  {dayLabel(d)}
                  {expanded && add(d)}
                </header>
                <div>
                  {d.workouts.map((w) => item(d, w))}
                  {!d.workouts.length && !expanded && add(d)}
                </div>
              </div>
            ))}
          </div>
        )}
        {!moving && <ErrorMessage error={action.error} />}
        {moving && (
          <MoveWorkout
            workout={moving}
            week={week}
            onClose={() => {
              action.setError(null);
              setMoving(undefined);
            }}
            onMove={(target) => void move(target, moving)}
            busy={action.busy}
            error={action.error}
          />
        )}
      </section>
      <div ref={panel}>
        {!expanded && <h2>{current.date === today ? 'Today’s workout' : dayLabel(current)}</h2>}
        {selected ? (
          <SessionFocus
            key={selected.id}
            workout={selected}
            dated={!!current.date}
            expanded={expanded}
            onMove={
              !selected.completion && !disconnected && !action.busy
                ? () => setMoving(selected)
                : undefined
            }
            onInspect={() => onInspect(selected.id)}
            onEditor={onEditor}
          />
        ) : (
          <p>No workouts scheduled for {dayLabel(current)}.</p>
        )}
      </div>
    </div>
  );
}

function MoveWorkout({
  workout,
  week,
  onClose,
  onMove,
  busy,
  error,
}: {
  workout: Workout;
  week: PlanWeek;
  onClose: () => void;
  onMove: (d: Pick<Day, 'day' | 'date'>) => void;
  busy: boolean;
  error: ReturnType<typeof useAction>['error'];
}) {
  const [number, setNumber] = useState(week.week);
  const offset = (number - 1) * 7;
  return (
    <Modal
      open
      onClose={onClose}
      title="Move to day"
      description={workout.title}
      blockDismiss={busy}
    >
      <div className="dialog-body move-days">
        <header className="season-line">
          <Button
            variant="outline"
            disabled={busy || number === 1}
            onClick={() => setNumber(number - 1)}
          >
            Previous
          </Button>
          <strong>Week {number}</strong>
          <Button
            variant="outline"
            disabled={busy || offset + 7 >= 3660}
            onClick={() => setNumber(number + 1)}
          >
            Next
          </Button>
        </header>
        {Array.from({ length: Math.min(7, 3660 - offset) }, (_, idx) => {
          const day = offset + idx + 1;
          const date = week.date ? addDays(week.date, (number - week.week) * 7 + idx) : null;
          const current = workout.schedule.kind === 'plan' && day === workout.schedule.day;
          return (
            <Button
              key={day}
              variant="ghost"
              disabled={busy || current}
              onClick={() => onMove({ day, date })}
            >
              {date && (
                <strong>
                  {dateLabel(date, { weekday: 'short', month: 'short', day: 'numeric' })}
                </strong>
              )}{' '}
              Day {day}
              {current ? ' · Current' : ''}
            </Button>
          );
        })}
        <ErrorMessage error={error} />
        <Button variant="outline" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}
