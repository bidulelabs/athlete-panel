import type { Workout } from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  useAction,
  useWorkspace,
  useConfirm,
  dateLabel,
} from '@athlete-panel/ui';
import { ArrowRight, Plus } from 'lucide-react';
import { useState, useRef } from 'react';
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
const dayLabel = ({ day, date }: Day) =>
  date ? dateLabel(date, { weekday: 'short', day: 'numeric' }) : `Day ${day}`;

export function PlanSchedule({
  week,
  today,
  expanded,
  onExpand,
  onEditor,
  onInspect,
}: {
  week: PlanWeek;
  today: string;
  expanded: boolean;
  onExpand: () => void;
  onEditor: (editor: SessionEditor) => void;
  onInspect: (id: string) => void;
}) {
  const { request, isMobile, disconnected } = useWorkspace();
  const confirm = useConfirm();
  const action = useAction();
  const dragged = useRef<Workout | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState<number | null>(null);
  // Keep the initiating session selected through a save so its receipt and Undo stay available.
  const [picked, setPicked] = useState<{ day: number; id?: string }>(() => {
    const initial =
      week.days.find((d) => d.date === today && d.workouts.length) ??
      week.days.find((d) => d.workouts.some((w) => !w.completion && w.kind !== 'rest')) ??
      week.days.find((d) => d.workouts.length) ??
      week.days[0]!;
    return { day: initial.day, id: initial.workouts[0]?.id };
  });
  const current = week.days.find((d) => d.day === picked.day) ?? week.days[0]!;
  const selected = current.workouts.find((w) => w.id === picked.id) ?? current.workouts[0];
  const add = (day: Day) => (
    <Button
      variant="ghost"
      aria-label={`Add workout on ${dayLabel(day)}`}
      onClick={() => onEditor({ kind: 'add', day: day.day })}
    >
      <Plus size={16} />
    </Button>
  );
  async function move(target: Day) {
    setOver(null);
    const w = dragged.current;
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
    if (await confirm(`Move “${w.title}” to ${dayLabel(target)}?`, 'Move workout')) {
      void action.run(async () => {
        await mutate(request, [
          {
            action: 'workout.update',
            id: w.id,
            expectedRevision: w.revision,
            values: { schedule },
          },
        ]);
        setPicked({ day: target.day, id: w.id });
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
          setPicked({ day: day.day, id: w.id });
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
                  onClick={() => setPicked({ day: d.day })}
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
        <ErrorMessage error={action.error} />
      </section>
      <div ref={panel}>
        {!expanded && <h2>{current.date === today ? 'Today’s workout' : dayLabel(current)}</h2>}
        {selected ? (
          <SessionFocus
            key={selected.id}
            workout={selected}
            dated={!!current.date}
            expanded={expanded}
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
