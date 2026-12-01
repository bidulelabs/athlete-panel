'use client';

import { Button } from '@athlete-panel/ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Injury, Note, TrainingEvent, WorkspaceState } from '@athlete-panel/contracts';
import { Flag, NotebookPen, Plus, CalendarDays, HeartPulse, ArrowUpRight } from 'lucide-react';
import {
  AddButton,
  addDays,
  dateLabel,
  ErrorMessage,
  ExtensionSlot,
  localDate,
  Modal,
  useWorkspace,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { effectiveDate } from '../training/public/shared';
import { weeklySummary, weekTargets } from '../training/public/shared';
import { WeeklySummary } from './weekly-summary';
import { weeklySleep, weeklyHrv } from './weekly-sleep';
import { WorkoutEditor, WorkoutInspector } from '../training/public/client';
import { ContextEditor } from '../athlete/public/client';
import {
  ActivityCard,
  WorkoutCard,
  ActivityDetails,
  ContextCard,
  ContextDetails,
  SleepCard,
  SleepDetails,
  type CardSelection,
  type ContextItem,
} from './cards';
import { injuriesOnDate, sleepNights, type SleepNight } from './projection';
import './layout.css';
import { useCalendarNavigation } from './navigation';
import { CalendarNavigation } from './month-picker';
import { useWorkoutDrag } from './workout-drag';
import { isCurrentSlot, scheduledWorkouts, scheduleOnDate } from './workout-move';

type EditorState = {
  kind: 'note' | 'event' | 'injury';
  record?: Note | TrainingEvent | Injury;
  defaultDate?: string;
};

function InjurySaveConfirmation({
  startDate,
  onDismiss,
}: {
  startDate?: string;
  onDismiss: () => void;
}) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (startDate)
      notice.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }, [startDate]);
  return (
    <div
      ref={notice}
      className={startDate ? 'success-message calendar-injury-confirmation' : undefined}
    >
      <span role="status">
        {startDate && (
          <>
            Injury saved. First card on {dateLabel(startDate, { dateStyle: 'long' })}. Find it in
            Settings → Injury constraints.
          </>
        )}
      </span>
      {startDate && (
        <Button
          type="button"
          variant="link"
          size="sm"
          aria-label="Dismiss injury confirmation"
          onClick={onDismiss}
        >
          Dismiss
        </Button>
      )}
    </div>
  );
}

function Day({
  date,
  today,
  selectedDate,
  data,
  nights,
  selectedId,
  drag,
  onWorkout,
  onCard,
  onQuickAdd,
  children,
}: {
  date: string;
  today: string;
  selectedDate: string | null;
  data: WorkspaceState;
  nights: SleepNight[];
  selectedId: string | null;
  drag: ReturnType<typeof useWorkoutDrag>;
  onWorkout: (id: string) => void;
  onCard: (card: CardSelection) => void;
  onQuickAdd: (date: string) => void;
  children?: ReactNode;
}) {
  const workouts = useMemo(() => scheduledWorkouts(data, date), [data, date]);
  const schedule = drag.active && scheduleOnDate(drag.active, data.plans, date);
  const unavailable = typeof schedule === 'string' ? schedule : undefined;
  const target = drag.target?.date === date ? drag.target : null;
  const insertion =
    target && !unavailable && drag.active && !isCurrentSlot(workouts, drag.active.id, target)
      ? target
      : null;
  const notes = data.notes.filter((note) => effectiveDate(note, data.plans) === date);
  const events = data.events.filter((event) => event.date === date);
  const injuries = injuriesOnDate(data.injuries, date, today);
  const activities = data.activities.filter(
    (activity) =>
      activity.localDate === date &&
      !workouts.some((workout) => workout.completion?.activityId === activity.id),
  );
  const manualActuals = data.workouts.filter(
    (workout) =>
      workout.completion?.source === 'manual' &&
      workout.completion.status !== 'skipped' &&
      workout.completion.performedDate === date &&
      effectiveDate(workout, data.plans) !== date,
  );
  const sleep = nights.filter((night) => night.date === date);
  const empty =
    !workouts.length &&
    !activities.length &&
    !manualActuals.length &&
    !notes.length &&
    !events.length &&
    !injuries.length &&
    !sleep.length;
  return (
    <div
      className={`calendar-day ${date === today ? 'is-today' : ''} ${empty ? 'is-empty' : ''}`}
      data-date={date}
      data-selected={date === selectedDate || undefined}
      tabIndex={-1}
      aria-current={date === today ? 'date' : undefined}
      aria-describedby={date === selectedDate ? 'calendar-selected-day' : undefined}
      data-drop-unavailable={unavailable ? true : undefined}
      data-drop-target={target ? true : undefined}
      onDragOver={(event) => drag.over(event, date, Boolean(unavailable))}
      onDragLeave={(event) => drag.leave(event, date)}
      onDrop={(event) => drag.drop(event, date)}
      role="group"
      aria-label={dateLabel(date, { weekday: 'long', day: 'numeric', month: 'long' })}
    >
      <div className="calendar-day-head">
        <span className="week-mobile-label">{dateLabel(date, { weekday: 'short' })}</span>
        <span className="day-number">{Number(date.slice(-2))}</span>
        {date === selectedDate && (
          <span id="calendar-selected-day" className="calendar-selected-label">
            Selected
          </span>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="icon-button calendar-day-rail-add"
          aria-label={`Add to ${dateLabel(date)}`}
          onClick={() => onQuickAdd(date)}
        >
          <Plus size={13} />
        </Button>
      </div>
      {target && unavailable && <span className="calendar-drop-reason">{unavailable}</span>}
      <div className="calendar-day-content">
        {workouts.map((workout) => (
          <WorkoutCard
            key={workout.id}
            workout={workout}
            plannedDate={date}
            selected={selectedId === workout.id}
            units={data.profile?.units}
            onClick={() => onWorkout(workout.id)}
            onPickup={drag.enabled && !workout.completion ? drag.start : undefined}
            dropEdge={insertion?.anchorId === workout.id ? insertion.edge : undefined}
          />
        ))}
        {insertion?.anchorId === null && <div className="calendar-drop-end" aria-hidden="true" />}
        {activities.map((activity) => {
          const linked = data.workouts.find(
            (workout) => workout.completion?.activityId === activity.id,
          );
          return linked ? (
            <WorkoutCard
              key={activity.id}
              workout={linked}
              actual
              plannedDate={effectiveDate(linked, data.plans)!}
              selected={selectedId === linked.id}
              units={data.profile?.units}
              onClick={() => onWorkout(linked.id)}
            />
          ) : (
            <ActivityCard
              key={activity.id}
              activity={activity}
              units={data.profile?.units}
              onClick={() => onCard({ kind: 'activity', id: activity.id })}
            />
          );
        })}
        {manualActuals.map((workout) => (
          <WorkoutCard
            key={`actual-${workout.id}`}
            workout={workout}
            actual
            plannedDate={effectiveDate(workout, data.plans)!}
            selected={selectedId === workout.id}
            units={data.profile?.units}
            onClick={() => onWorkout(workout.id)}
          />
        ))}
        {sleep.map((night) => (
          <SleepCard
            key={night.id}
            night={night}
            onClick={() => onCard({ kind: 'sleep', id: night.id })}
          />
        ))}
        {events.map((record) => (
          <ContextCard
            key={record.id}
            item={{ kind: 'event', record }}
            onClick={() => onCard({ kind: 'event', id: record.id })}
          />
        ))}
        {notes.map((record) => (
          <ContextCard
            key={record.id}
            item={{ kind: 'note', record }}
            onClick={() => onCard({ kind: 'note', id: record.id })}
          />
        ))}
        {injuries.map((record) => (
          <ContextCard
            key={record.id}
            item={{ kind: 'injury', record }}
            onClick={() => onCard({ kind: 'injury', id: record.id })}
          />
        ))}
        {children}
        <Button
          variant="unstyled"
          className="calendar-day-add"
          aria-label={`Add to ${dateLabel(date)}`}
          onClick={() => onQuickAdd(date)}
        >
          <Plus size={14} />
          <span>Add</span>
        </Button>
      </div>
    </div>
  );
}

function CardDetails({
  selection,
  nights,
  onClose,
  onEdit,
  onOpenWorkout,
}: {
  selection: CardSelection;
  nights: SleepNight[];
  onClose: () => void;
  onEdit: (item: ContextItem) => void;
  onOpenWorkout: (id: string) => void;
}) {
  const { data } = useWorkspace();
  // Resolve from refreshed workspace data rather than keeping a stale record snapshot.
  if (selection.kind === 'sleep') {
    const night = nights.find((night) => night.id === selection.id);
    if (night) return <SleepDetails night={night} onClose={onClose} />;
  }
  if (selection.kind === 'activity') {
    const activity = data.activities.find((activity) => activity.id === selection.id);
    if (activity)
      return (
        <ActivityDetails
          activity={activity}
          linkedWorkout={data.workouts.find(
            (workout) => workout.completion?.activityId === activity.id,
          )}
          onClose={onClose}
          onOpenWorkout={onOpenWorkout}
        />
      );
  }
  const note =
    selection.kind === 'note' ? data.notes.find((note) => note.id === selection.id) : undefined;
  const event =
    selection.kind === 'event' ? data.events.find((event) => event.id === selection.id) : undefined;
  const injury =
    selection.kind === 'injury'
      ? data.injuries.find((injury) => injury.id === selection.id)
      : undefined;
  const item: ContextItem | undefined = note
    ? { kind: 'note', record: note }
    : event
      ? { kind: 'event', record: event }
      : injury
        ? { kind: 'injury', record: injury }
        : undefined;
  if (item) return <ContextDetails item={item} onClose={onClose} onEdit={onEdit} />;
  return (
    <Modal open onClose={onClose} title="Record unavailable">
      <div className="dialog-body">
        <p>This record is no longer in the current calendar. Refresh or select another card.</p>
      </div>
    </Modal>
  );
}

export default function CalendarPage({ data }: PluginPageProps) {
  const { from } = useWorkspace();
  const today = localDate(new Date(), data.profile?.timezone);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addingDate, setAddingDate] = useState<string | null>(null);
  const [quickAddDate, setQuickAddDate] = useState<string | null>(null);
  const [savedOpenInjury, setSavedOpenInjury] = useState<{
    originDate: string;
    startDate: string;
  } | null>(null);
  const { calendarRef, navigationRef, selectedDate, ...navigation } = useCalendarNavigation(
    today,
    () => setSavedOpenInjury(null),
  );
  const drag = useWorkoutDrag(calendarRef);
  const [context, setContext] = useState<EditorState | null>(null);
  const [detail, setDetail] = useState<(CardSelection & { originDate?: string }) | null>(null);
  const nights = useMemo(() => sleepNights(data.health), [data.health]);
  const selected = data.workouts.find((workout) => workout.id === selectedId);
  const weeks = useMemo(
    () =>
      [0, 1, 2].map((week) => {
        const weekStart = addDays(from, week * 7);
        return {
          weekStart,
          total: weeklySummary(data, weekStart),
          sleep: weeklySleep(data.health, weekStart, today),
          hrv: weeklyHrv(data.health, weekStart, today),
          durationTarget: weekTargets(data.periods, weekStart)?.weeklyDurationSeconds ?? null,
        };
      }),
    [data, from, today],
  );
  return (
    <section
      ref={calendarRef}
      className="calendar-workspace"
      aria-label="Training calendar workspace"
    >
      <header className="calendar-toolbar">
        <h1>Training calendar</h1>
        <AddButton onClick={() => setAddingDate(today)}>Add workout</AddButton>
      </header>
      <ExtensionSlot kind="calendar-header" />
      <div ref={navigationRef} className="calendar-sticky">
        <nav className="calendar-navigation" aria-label="Calendar date navigation">
          <CalendarNavigation today={today} selectedDate={selectedDate} {...navigation} />
        </nav>
        <ErrorMessage error={drag.error} />
        <span role="status" aria-atomic="true" className="sr-only">
          {drag.announcement}
        </span>
        <div className={`calendar-layout ${selected ? '' : 'no-inspector'}`}>
          <div className="calendar-weekdays">
            {Array.from({ length: 7 }, (_, index) =>
              dateLabel(addDays(from, index), { weekday: 'short' }),
            ).map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
        </div>
      </div>
      {data.workouts.length === 0 && (
        <div className="first-workout-banner">
          <CalendarDays size={24} />
          <div>
            <h2>A clear week starts here.</h2>
            <p>Add a workout or create a plan. Your calendar will take shape as you go.</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="button small"
            onClick={() => setAddingDate(today)}
          >
            Add your first workout <ArrowUpRight size={14} />
          </Button>
        </div>
      )}
      <div className={`calendar-layout ${selected ? '' : 'no-inspector'}`}>
        <div className="calendar-main" onDragEnd={drag.end}>
          {weeks.map(({ weekStart, total, sleep, hrv, durationTarget }) => {
            return (
              <section
                className="calendar-week"
                data-week-start={weekStart}
                key={weekStart}
                aria-label={`Week of ${dateLabel(weekStart)}`}
              >
                <WeeklySummary
                  summary={total}
                  sleep={sleep}
                  hrv={hrv}
                  units={data.profile?.units ?? 'metric'}
                  today={today}
                  durationTarget={durationTarget}
                  onSession={(session) => {
                    if (session.kind === 'activity')
                      setDetail({ kind: 'activity', id: session.id });
                    else setSelectedId(session.id);
                  }}
                />
                <div className="calendar-days">
                  {Array.from({ length: 7 }, (_, index) => {
                    const date = addDays(weekStart, index);
                    // Mount the live region on this day before a successful save updates its text.
                    const editingInjury =
                      context?.kind === 'injury' && context.defaultDate === date;
                    const noticeStart =
                      savedOpenInjury?.originDate === date && savedOpenInjury.startDate > today
                        ? savedOpenInjury.startDate
                        : undefined;
                    return (
                      <Day
                        key={date}
                        date={date}
                        today={today}
                        selectedDate={selectedDate}
                        data={data}
                        nights={nights}
                        selectedId={selectedId}
                        drag={drag}
                        onWorkout={setSelectedId}
                        onCard={(card) => setDetail({ ...card, originDate: date })}
                        onQuickAdd={setQuickAddDate}
                      >
                        {(editingInjury || noticeStart) && (
                          <InjurySaveConfirmation
                            startDate={noticeStart}
                            onDismiss={() => setSavedOpenInjury(null)}
                          />
                        )}
                      </Day>
                    );
                  })}
                </div>
              </section>
            );
          })}
          <div className="calendar-footer">
            <span>
              Calendar timezone · {data.profile?.timezone ?? 'Set your timezone in profile'}
            </span>
            <span>Your training stays on this instance</span>
          </div>
          <ExtensionSlot kind="calendar" selection={{ kind: 'date', id: from }} />
        </div>
        {selected && (
          <WorkoutInspector
            workout={selected}
            onClose={() => setSelectedId(null)}
            onActivityDetails={(id) => setDetail({ kind: 'activity', id })}
          />
        )}
      </div>
      {detail && (
        <CardDetails
          key={`${detail.kind}:${detail.id}`}
          selection={detail}
          nights={nights}
          onClose={() => setDetail(null)}
          onEdit={(item) => {
            setDetail(null);
            setContext({ ...item, defaultDate: detail.originDate });
          }}
          onOpenWorkout={(id) => {
            setDetail(null);
            setSelectedId(id);
          }}
        />
      )}
      {addingDate && <WorkoutEditor defaultDate={addingDate} onClose={() => setAddingDate(null)} />}
      {context && (
        <ContextEditor
          {...context}
          onInjurySaved={(startDate, endDate) => {
            const originDate = context.defaultDate;
            setSavedOpenInjury(originDate && endDate === null ? { originDate, startDate } : null);
          }}
          onClose={() => setContext(null)}
        />
      )}
      <Modal
        open={Boolean(quickAddDate)}
        onClose={() => setQuickAddDate(null)}
        title={quickAddDate ? `Add to ${dateLabel(quickAddDate)}` : 'Add to calendar'}
      >
        <div className="dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <Button
            variant="outline"
            className="button"
            onClick={() => {
              setAddingDate(quickAddDate);
              setQuickAddDate(null);
            }}
          >
            <Plus size={16} />
            Workout
          </Button>
          {(['note', 'event', 'injury'] as const).map((kind) => (
            <Button
              variant="outline"
              className="button"
              key={kind}
              onClick={() => {
                setContext({ kind, defaultDate: quickAddDate ?? undefined });
                setQuickAddDate(null);
              }}
            >
              {kind === 'note' ? (
                <NotebookPen size={16} />
              ) : kind === 'event' ? (
                <Flag size={16} />
              ) : (
                <HeartPulse size={16} />
              )}
              {kind === 'injury' ? 'Injury constraint' : kind[0]!.toUpperCase() + kind.slice(1)}
            </Button>
          ))}
        </div>
      </Modal>
    </section>
  );
}
