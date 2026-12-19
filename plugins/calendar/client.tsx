'use client';

import { Button } from '@athlete-panel/ui';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  type Injury,
  type Note,
  type TrainingEvent,
  type WorkspaceState,
} from '@athlete-panel/contracts';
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
  WorkspaceDraftBoundary,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { effectiveDate } from '../training/public/shared';
import { weeklySummary, weekTargets } from '../training/public/shared';
import { WeeklySummary } from './weekly-summary';
import { DuplicateWeekDialog } from './duplicate-week-dialog';
import { weeklySleep, weeklyHrv } from './weekly-sleep';
import { TodayBanner } from './today-banner';
import { todaySessions } from './today-sessions';
import {
  LinkWorkoutDialog,
  WorkoutEditor,
  WorkoutInspector,
  useInspectedWorkout,
} from '../training/public/client';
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
import { CalendarDayCell, CalendarGrid } from './grid';
import type { PhoneCalendarPosition } from './navigation';
import { SavedCalendar } from './offline/saved-calendar';
import { useWorkoutDrag } from './workout-drag';
import { isCurrentSlot, scheduledWorkouts, scheduleOnDate } from './workout-move';
import { TodaysWorkoutsEntry } from './todays-workouts-entry';
import { OfflineCalendarFooter, OfflineCalendarSync, OfflineCalendarWarning } from './offline/sync';

export const contributions = {
  'offline-calendar': OfflineCalendarSync,
  'todays-workouts': TodaysWorkoutsEntry,
};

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
  const linkTarget = drag.linkTarget?.date === date ? drag.linkTarget : null;
  const refusal =
    linkTarget && typeof linkTarget.command === 'string' ? linkTarget.command : undefined;
  const hoveredWorkout = !refusal && linkTarget?.hovered === 'workout' && linkTarget.workout.id;
  const hoveredActivity = !refusal && linkTarget?.hovered === 'activity' && linkTarget.activity.id;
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
    <CalendarDayCell
      date={date}
      today={today}
      empty={empty}
      selectedDate={selectedDate}
      onQuickAdd={onQuickAdd}
      drop={{
        targeted: Boolean(target || refusal),
        unavailable: refusal ?? (linkTarget ? undefined : unavailable),
        onDragOver: (event) => drag.over(event, date, Boolean(unavailable)),
        onDragLeave: (event) => drag.leave(event, date),
        onDrop: (event) => drag.drop(event, date),
      }}
    >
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
          linkTarget={hoveredWorkout === workout.id}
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
            onPickup={drag.enabled ? drag.startActivity : undefined}
            linkTarget={hoveredActivity === activity.id}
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
    </CalendarDayCell>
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
  const { from, anchorDate, setFrom, initialWorkoutId } = useWorkspace();
  const phonePosition = useRef<PhoneCalendarPosition | null>(null);
  const [selectedId, setSelectedId] = useState(initialWorkoutId);
  return (
    <WorkspaceDraftBoundary
      offlineView={
        <SavedCalendar
          phonePosition={phonePosition}
          initialDate={anchorDate ?? from}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onDateChange={setFrom}
        />
      }
    >
      <OnlineCalendar
        data={data}
        selectedId={selectedId}
        setSelectedId={setSelectedId}
        phonePosition={phonePosition}
      />
    </WorkspaceDraftBoundary>
  );
}

function OnlineCalendar({
  data,
  phonePosition,
  selectedId,
  setSelectedId,
}: {
  data: WorkspaceState;
  phonePosition: RefObject<PhoneCalendarPosition | null>;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
}) {
  const { from, anchorDate, weekStartsOn, setFrom, dateNavigationReady, envelope } = useWorkspace();
  const today = localDate(new Date(), data.profile?.timezone);
  const [addingDate, setAddingDate] = useState<string | null>(null);
  const openAfterChooser = useRef<(() => void) | null>(null);
  const [quickAddDate, setQuickAddDate] = useState<string | null>(null);
  const [savedOpenInjury, setSavedOpenInjury] = useState<{
    originDate: string;
    startDate: string;
  } | null>(null);
  const calendarRef = useRef<HTMLElement>(null);
  const drag = useWorkoutDrag(calendarRef);
  const [context, setContext] = useState<EditorState | null>(null);
  const [duplicatingWeek, setDuplicatingWeek] = useState<{ start: string; end: string } | null>(
    null,
  );
  const [detail, setDetail] = useState<(CardSelection & { originDate?: string }) | null>(null);
  const nights = useMemo(() => sleepNights(data.health), [data.health]);
  const { selected, onDraftChange } = useInspectedWorkout(data.workouts, selectedId, setSelectedId);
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
    <>
      <CalendarGrid
        phonePosition={phonePosition}
        from={from}
        anchorDate={anchorDate}
        calendarRef={calendarRef}
        onNavigate={() => setSavedOpenInjury(null)}
        dateNavigationReady={dateNavigationReady}
        onDragEnd={drag.end}
        todayBanner={
          <TodayBanner
            today={today}
            workouts={todaySessions(data, today, from)}
            units={data.profile?.units ?? 'metric'}
            onOpenSession={setSelectedId}
          />
        }
        headerExtensions={<ExtensionSlot kind="calendar-header" />}
        navigationStatus={
          <>
            <ErrorMessage error={drag.error} />
            <span role="status" aria-atomic="true" className="sr-only">
              {drag.announcement}
            </span>
          </>
        }
        weekStartsOn={weekStartsOn}
        timezone={data.profile?.timezone}
        setDate={setFrom}
        toolbarAction={<AddButton onClick={() => setAddingDate(today)}>Add workout</AddButton>}
        banner={<OfflineCalendarWarning />}
        footerDetails={<OfflineCalendarFooter />}
        beforeWeeks={
          !envelope.hasWorkouts && (
            <div className="first-workout-banner">
              <CalendarDays size={24} />
              <div>
                <h2>A clear week starts here.</h2>
                <p>Add a workout or create a plan. Your calendar will take shape as you go.</p>
              </div>
              <div className="first-workout-actions">
                <Button
                  variant="outline"
                  size="sm"
                  className="button small"
                  onClick={() => setAddingDate(today)}
                >
                  Add your first workout <ArrowUpRight size={14} />
                </Button>
                <Button asChild variant="outline" size="sm" className="button small">
                  <a href="/plans?create=1">Create a plan</a>
                </Button>
              </div>
            </div>
          )
        }
        renderWeek={(_, index) => {
          const { total, sleep, hrv, durationTarget } = weeks[index]!;
          return (
            <WeeklySummary
              summary={total}
              sleep={sleep}
              hrv={hrv}
              units={data.profile?.units ?? 'metric'}
              today={today}
              durationTarget={durationTarget}
              onDuplicateWeek={() =>
                setDuplicatingWeek({ start: total.startDate, end: total.endDate })
              }
              onSession={(session) => {
                if (session.kind === 'activity') setDetail({ kind: 'activity', id: session.id });
                else setSelectedId(session.id);
              }}
            />
          );
        }}
        renderDay={(date, today, selectedDate) => {
          // Mount the live region on this day before a successful save updates its text.
          const editingInjury = context?.kind === 'injury' && context.defaultDate === date;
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
        }}
        extensions={<ExtensionSlot kind="calendar" selection={{ kind: 'date', id: from }} />}
        inspector={
          selected && (
            <WorkoutInspector
              key={selected.id}
              workout={selected}
              onDraftChange={onDraftChange}
              onClose={() => setSelectedId(null)}
            />
          )
        }
      />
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
      {duplicatingWeek && (
        <DuplicateWeekDialog
          sourceStart={duplicatingWeek.start}
          sourceEnd={duplicatingWeek.end}
          onClose={() => setDuplicatingWeek(null)}
        />
      )}
      {drag.manualLogToReplace && (
        <LinkWorkoutDialog
          activity={drag.manualLogToReplace.activity}
          workoutId={drag.manualLogToReplace.workout.id}
          onClose={drag.keepManualLog}
        />
      )}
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
        afterClose={() => {
          const open = openAfterChooser.current;
          openAfterChooser.current = null;
          open?.();
        }}
        onClose={() => setQuickAddDate(null)}
        title={quickAddDate ? `Add to ${dateLabel(quickAddDate)}` : 'Add to calendar'}
      >
        <div className="dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <Button
            variant="outline"
            className="button"
            onClick={() => {
              openAfterChooser.current = () => setAddingDate(quickAddDate);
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
                openAfterChooser.current = () =>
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
    </>
  );
}
