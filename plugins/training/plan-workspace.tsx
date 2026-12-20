import type { Plan, TrainingEvent, Workout } from '@athlete-panel/contracts';
import {
  Button,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  calendarAddressForDate,
  dateLabel,
  startOfWeek,
  useTabInAddress,
  useWorkspace,
} from '@athlete-panel/ui';
import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flag,
  Plus,
  Target,
  CircleCheck,
  Timer,
} from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { CompletionEditor, WorkoutEditor, WorkoutInspector, useInspectedWorkout } from './editors';
import { todayInTimeZone } from './dates';
import { activePlan } from './season-timeline-positions';
import { sortPlans } from './plan-order';
import { nextPlanStart, planPhases } from './plan-phases';
import { planVolume, planWeekNumber, type PlanWeek } from './plan-volume';
import { PhasePlanner, VolumeChart, volumeLabel } from './plan-chart';
import { AddPhaseButton } from './phases';
import { WeekTarget } from './phase-weeks';
import { PlanTimeline } from './plan-timeline';
import { PlanSchedule } from './plan-schedule';
import { SessionStats, SessionStatus, type SessionEditor } from './plan-session';
import './plan-workspace.css';

const views = ['overview', 'week', 'phases'] as const;
function readAddress() {
  const url = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  return { id: url.get('focus'), week: Number(url.get('week')) };
}
export function usePlanFocus() {
  const [focus, setFocus] = useState(readAddress);
  useEffect(() => {
    const read = () => setFocus(readAddress());
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  function choose(id: string, week: number, overview = false) {
    setFocus({ id, week });
    const url = new URL(window.location.href);
    url.searchParams.set('focus', id);
    if (week) url.searchParams.set('week', String(week));
    else url.searchParams.delete('week');
    url.searchParams.delete('phase');
    if (overview) url.searchParams.delete('tab');
    window.history.replaceState(window.history.state, '', url);
  }
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const { data } = useWorkspace();
  const today = todayInTimeZone(data.profile?.timezone);
  const plans = sortPlans(data.plans, today);
  const plan = plans.find((p) => p.id === focus.id) ?? activePlan(plans, today) ?? plans[0];
  return { focus, choose, open, setOpen, opener, plans, plan, today };
}
export function PlanWorkspace({
  selection: { focus, choose, plan: currentPlan, plans, today, opener, setOpen, open },
  onDetails,
  onEdit,
}: {
  selection: ReturnType<typeof usePlanFocus>;
  onDetails: (id: string) => void;
  onEdit: (plan: Plan) => void;
}) {
  const workspace = useWorkspace();
  const { data, slots } = workspace;
  const plan = currentPlan!;
  const [picked, setPicked] = useState<{ planId: string; day: number; id?: string }>();

  const [view, setView] = useTabInAddress(views);
  const [phaseId, selectPhase] = useState(() =>
    view === 'phases' && typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('phase')
      : null,
  );
  function setPhase(id: string | null) {
    selectPhase(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('phase', id);
    else url.searchParams.delete('phase');
    window.history.replaceState(window.history.state, '', url);
  }
  const [inspectId, inspect] = useState<string | null>(null);
  const [editor, setEditor] = useState<SessionEditor | null>(null);
  const workouts = data.workouts.filter(
    (w) => w.schedule.kind === 'plan' && w.schedule.planId === plan.id,
  );
  const { selected, onDraftChange } = useInspectedWorkout(workouts, inspectId, inspect);
  const phases = planPhases(plan, plans, data.periods);
  const weeks = planVolume(plan, plans, phases, workouts);
  const start = plan.startDate;
  const todayWeek = start ? planWeekNumber(start, today) : 1;
  const current =
    weeks[focus.week - 1] ?? weeks[Math.max(0, Math.min(weeks.length, todayWeek) - 1)]!;
  const { week, days, phase } = current;
  const phaseSelection = phases.find((p) => p.id === phaseId) ?? phase ?? phases[0];
  const end = weeks.at(-1)!.days.at(-1)!.date;
  const next = nextPlanStart(plan, plans);
  const slot = slots.find((s) => s.id === 'race-course-link' && s.kind === 'inspector');
  const RaceLink = slot?.kind === 'inspector' ? slot.component : null;
  const races = data.events
    .filter(
      (event) =>
        event.kind === 'race' &&
        start &&
        end &&
        event.date >= start &&
        event.date <= end &&
        (!next || event.date < next),
    )
    .sort(
      (a, b) =>
        (a.priority ?? 'Z').localeCompare(b.priority ?? 'Z') || a.date.localeCompare(b.date),
    );
  const goal = races[0];
  const defaultDay =
    days.find((d) => d.date === today) ??
    days.find((d) => d.workouts.some((w) => !w.completion && w.kind !== 'rest')) ??
    days.find((d) => d.workouts.length) ??
    days[0]!;
  const selectedDay =
    (picked?.planId === plan.id && days.find((d) => d.day === picked.day)) || defaultDay;
  const selectedSession =
    selectedDay.workouts.find((w) => w.id === picked?.id) ?? selectedDay.workouts[0];
  const localToday = weeks[todayWeek - 1]?.days.find((d) => d.date === today);
  // Pin the initial choice so completing a session never replaces its receipt with the next workout.
  if (!picked || Math.ceil(picked.day / 7) !== week)
    setPicked({ planId: plan.id, day: selectedDay.day, id: selectedSession?.id });
  function pick(day: number, id?: string) {
    setPicked({ planId: plan.id, day, id });
    if (Math.ceil(day / 7) !== week) choose(plan.id, Math.ceil(day / 7));
  }
  function showWeek(n: number) {
    if (week !== n) setPicked(undefined);
    selectPhase(null);
    choose(plan.id, n);
    if (view === 'phases') setView('week');
  }
  function followWorkout(w: Workout) {
    if (w.schedule.kind === 'plan' && w.schedule.planId === plan.id) pick(w.schedule.day, w.id);
  }
  const close = () => setEditor(null);
  return (
    <div className="season-workspace plan-workspace">
      <PlanHeader
        plan={plan}
        current={current}
        end={end}
        count={weeks.length}
        goal={RaceLink ? goal : undefined}
        day={selectedDay.day}
        open={open}
        onPlan={(button) => {
          opener.current = button;
          setOpen(true);
        }}
        phases={view === 'phases'}
        setEditor={setEditor}
      />
      <Tabs value={view} onValueChange={(tab) => setView(tab as typeof view)}>
        <div className="season-nav">
          <TabsList className="workspace-tabs" aria-label="Plan views">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="week">Week planner</TabsTrigger>
            <TabsTrigger value="phases">Phases</TabsTrigger>
          </TabsList>
          <Button variant="ghost" aria-label="Plan details" onClick={() => onDetails(plan.id)}>
            <BookOpen size={15} />
            <span>Plan details</span>
          </Button>
        </div>
        <TabsContent value={view}>
          {view === 'phases' ? (
            <PhasePlanner
              phases={phases}
              plan={plan}
              weeks={weeks}
              current={current}
              selected={phaseSelection}
              onSchedule={() => onEdit(plan)}
              onPhase={setPhase}
              onWeek={showWeek}
            />
          ) : (
            <>
              {view === 'overview' && localToday && workouts.length > 0 && (
                <TodaySessions
                  day={localToday}
                  onAdd={() => setEditor({ kind: 'add', day: localToday.day })}
                  onInspect={(id) => {
                    pick(localToday.day, id);
                    inspect(id);
                  }}
                />
              )}
              {view === 'overview' &&
                (!workouts.length ? (
                  <div className="plan-intro">
                    <h2>Start your first week</h2>
                    <p>
                      {start
                        ? 'Select a day to add a workout.'
                        : 'Add workouts by day. You can schedule the plan whenever you’re ready.'}
                    </p>
                    <Button
                      variant="outline"
                      onClick={() => setEditor({ kind: 'add', day: selectedDay.day })}
                    >
                      Add first workout
                    </Button>
                    {!start && (
                      <Button variant="link" onClick={() => onEdit(plan)}>
                        Set start date
                      </Button>
                    )}
                  </div>
                ) : (
                  <VolumeChart weeks={weeks} current={current} onWeek={showWeek} />
                ))}
              {view === 'overview' && (
                <PlanTimeline
                  plan={plan}
                  end={end}
                  selectedWeek={current.date}
                  onPhase={(id) => {
                    setPhase(id);
                    setView('phases');
                  }}
                />
              )}
              <WeekSummary
                current={current}
                todayWeek={localToday ? todayWeek : 0}
                onToday={() => {
                  if (localToday) pick(localToday.day);
                }}
                count={weeks.length}
                showWeek={showWeek}
                compact={view === 'week'}
                onPhases={() => {
                  if (phase) setPhase(phase.id);
                  setView('phases');
                }}
              />
              {RaceLink &&
                races
                  .filter((r) => days.some((d) => d.date === r.date))
                  .map((r) => (
                    <RaceLink
                      key={r.id}
                      {...workspace}
                      selection={{ kind: 'plan-race', id: r.id }}
                    />
                  ))}
              <PlanSchedule
                key={`${plan.id}-${week}`}
                current={selectedDay}
                selected={selectedSession}
                onPick={pick}
                week={current}
                today={today}
                expanded={view === 'week'}
                onExpand={() => setView('week')}
                onEditor={setEditor}
                onInspect={inspect}
              />
            </>
          )}
        </TabsContent>
      </Tabs>
      {selected && (
        <WorkoutInspector
          key={selected.id}
          workout={selected}
          onDraftChange={onDraftChange}
          onClose={() => inspect(null)}
          alwaysOverlay
        />
      )}
      {editor?.kind === 'add' && (
        <WorkoutEditor
          defaultPlan={plan}
          defaultDay={editor.day}
          onSaved={followWorkout}
          onClose={close}
        />
      )}
      {editor?.kind === 'edit' && (
        <WorkoutEditor workout={editor.workout} onSaved={followWorkout} onClose={close} />
      )}
      {editor?.kind === 'log' && (
        <CompletionEditor workout={editor.workout} onClose={close} onSaved={editor.onSaved} />
      )}
    </div>
  );
}

function TodaySessions({
  day,
  onAdd,
  onInspect,
}: {
  day: PlanWeek['days'][number];
  onAdd: () => void;
  onInspect: (id: string) => void;
}) {
  return (
    <div className="plan-today">
      <strong>Today · {dateLabel(day.date!)}</strong>
      {day.workouts.length === 0 ? (
        <Button variant="ghost" onClick={onAdd}>
          Add a session today
        </Button>
      ) : (
        day.workouts.map((w) => (
          <Button variant="unstyled" key={w.id} onClick={() => onInspect(w.id)}>
            <span>
              <strong>{w.title}</strong>
              <small>
                <SessionStats workout={w} />
              </small>
            </span>
            <SessionStatus workout={w} />
            <span>
              {w.kind === 'rest' || w.completion ? 'Review' : 'Review / log'}{' '}
              <ChevronRight size={14} />
            </span>
          </Button>
        ))
      )}
    </div>
  );
}

function WeekSummary({
  current,
  todayWeek,
  onToday,
  count,
  showWeek,
  compact,
  onPhases,
}: {
  current: PlanWeek;
  todayWeek: number;
  onToday: () => void;
  count: number;
  showWeek: (week: number) => void;
  compact: boolean;
  onPhases: () => void;
}) {
  const { weekStartsOn } = useWorkspace();
  const { week, date, days, phase } = current;
  const target = phase && date && date === startOfWeek(date, weekStartsOn);
  return (
    <>
      <div className="season-line week-navigation">
        <h2>Week {week}</h2>
        {date && (
          <a href={calendarAddressForDate(date)}>
            {dateLabel(date)} – {dateLabel(days.at(-1)!.date!)}
          </a>
        )}
        <div>
          {date && todayWeek >= 1 && todayWeek <= count && (
            <Button variant="outline" onClick={onToday}>
              Today
            </Button>
          )}
          <Button
            variant="outline"
            aria-label="Previous plan week"
            disabled={week === 1}
            onClick={() => showWeek(week - 1)}
          >
            <ChevronLeft size={16} />
          </Button>
          <Button
            variant="outline"
            aria-label="Next plan week"
            disabled={week === count}
            onClick={() => showWeek(week + 1)}
          >
            <ChevronRight size={16} />
          </Button>
        </div>
      </div>
      <dl className="season-stats" data-compact={compact || undefined}>
        <div>
          <dt>
            <CalendarDays />
            Planned
          </dt>
          <dd>{volumeLabel(current.planned)}</dd>
        </div>
        <div>
          <dt>
            <Timer />
            Recorded
          </dt>
          <dd>{volumeLabel(current.recorded)}</dd>
        </div>
        <div>
          <dt>
            <CircleCheck />
            Completed
          </dt>
          <dd>
            {current.completed} / {current.planned.sessions}
            <small className="week-breakdown">
              {(['partial', 'skipped', 'planned'] as const)
                .map((s) => {
                  const n = current.sessions.filter(
                    (w) => w.kind !== 'rest' && (w.completion?.status ?? 'planned') === s,
                  ).length;
                  return n ? `${n} ${s}` : null;
                })
                .filter(Boolean)
                .join(' · ')}
            </small>
          </dd>
        </div>
        <div>
          <dt>
            <Target />
            Weekly target
          </dt>
          <dd>
            {target ? (
              <WeekTarget phase={phase} weekStart={date} planned={current.planned} />
            ) : (
              <Button variant="link" onClick={onPhases}>
                {phase ? 'Calendar weeks' : 'View phases'}
              </Button>
            )}
          </dd>
        </div>
      </dl>
    </>
  );
}

function PlanHeader({
  plan,
  open,
  current,
  day,
  end,
  count,
  goal,
  onPlan,
  phases,
  setEditor,
}: {
  plan: Plan;
  open: boolean;
  current: PlanWeek;
  day: number;
  end: string | null;
  count: number;
  goal?: TrainingEvent;
  onPlan: (button: HTMLButtonElement) => void;
  phases: boolean;
  setEditor: (editor: SessionEditor) => void;
}) {
  const { date, week } = current;
  const start = plan.startDate;
  return (
    <header className="season-hero">
      <div>
        <div className="season-picker">
          <h2>
            <button
              className="plan-title"
              type="button"
              aria-label={`Select training plan, ${plan.title}`}
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={(e) => onPlan(e.currentTarget)}
            >
              {plan.title}
              <ChevronDown size={19} />
            </button>
          </h2>
        </div>
        <div className="season-meta">
          <span>
            <CalendarDays size={15} />
            {start && end
              ? `${dateLabel(start)} – ${dateLabel(end, { year: 'numeric', month: 'short', day: 'numeric' })}`
              : 'Unscheduled'}
          </span>
          <strong>
            Week {week} of {count}
          </strong>
          {goal && (
            <a href={`/races?race=${goal.id}&tab=overview`}>
              <Flag size={14} />
              {goal.title} ↗
            </a>
          )}
        </div>
      </div>
      {phases && start ? (
        <AddPhaseButton defaultStartDate={date ?? start} />
      ) : (
        <Button aria-label="Add workout" onClick={() => setEditor({ kind: 'add', day })}>
          <Plus size={16} />
          <span>Add workout</span>
        </Button>
      )}
    </header>
  );
}
