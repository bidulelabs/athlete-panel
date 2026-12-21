import type { Plan, TrainingEvent, Workout } from '@athlete-panel/contracts';
import {
  Button,
  calendarAddressForDate,
  dateLabel,
  duration,
  startOfWeek,
  useTabInAddress,
  useWorkspace,
} from '@athlete-panel/ui';
import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Flag,
  Layers,
  Plus,
} from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { CompletionEditor, WorkoutEditor, WorkoutInspector, useInspectedWorkout } from './editors';
import { todayInTimeZone } from './dates';
import { activePlan } from './season-timeline-positions';
import { sortPlans } from './plan-order';
import { nextPhaseStart, nextPlanStart, planPhases } from './plan-phases';
import { planVolume, planWeekNumber, type PlanWeek } from './plan-volume';
import { PhasePlanner, TrainingTimeline } from './plan-chart';
import { AddPhaseButton } from './phases';
import { weekTargets, targetRangeLabel } from './phase-targets';
import { PlanSchedule } from './plan-schedule';
import { SessionIcon, SessionStats, SessionStatus, type SessionEditor } from './plan-session';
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
  const { data } = useWorkspace();
  const today = todayInTimeZone(data.profile?.timezone);
  const plans = sortPlans(data.plans, today);
  const plan = plans.find((p) => p.id === focus.id) ?? activePlan(plans, today) ?? plans[0];
  return { focus, choose, plans, plan, today };
}

function revealPanel(panel: HTMLElement | null) {
  panel?.focus({ preventScroll: true });
  panel?.scrollIntoView({ block: 'start' });
}

export function PlanWorkspace({
  selection: { focus, choose, plan: currentPlan, plans, today },
  onEdit,
}: {
  selection: ReturnType<typeof usePlanFocus>;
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
  const weekRaces = races.filter((race) => days.some((d) => d.date === race.date));
  const phasePanel = useRef<HTMLElement>(null);
  const workoutPanel = useRef<HTMLElement>(null);
  const [agenda, setAgenda] = useState(false);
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
  if (picked?.planId !== plan.id || Math.ceil(picked.day / 7) !== week)
    setPicked({ planId: plan.id, day: selectedDay.day, id: selectedSession?.id });
  function pick(day: number, id?: string) {
    setPicked({ planId: plan.id, day, id });
    if (Math.ceil(day / 7) !== week) choose(plan.id, Math.ceil(day / 7));
  }
  function showWeek(n: number) {
    if (week !== n) setPicked(undefined);
    selectPhase(null);
    choose(plan.id, n);
    if (view === 'phases') setView('overview');
  }
  function showPhase(id: string | null, target = false) {
    setPhase(id);
    setView('phases');
    requestAnimationFrame(() => {
      const row =
        target &&
        phasePanel.current?.querySelector<HTMLButtonElement>(
          '.phase-comparison button[aria-current="true"]',
        );
      if (row) row.focus();
      else revealPanel(phasePanel.current);
    });
  }
  function followWorkout(w: Workout) {
    if (w.schedule.kind === 'plan' && w.schedule.planId === plan.id) {
      pick(w.schedule.day, w.id);
      setView('week');
    }
  }
  const close = () => setEditor(null);
  return (
    <div className="season-workspace plan-workspace">
      <WeekSummary
        current={current}
        todayWeek={localToday ? todayWeek : 0}
        count={weeks.length}
        showWeek={showWeek}
        onToday={() => {
          showWeek(todayWeek);
          if (localToday) pick(localToday.day);
        }}
        onPhase={showPhase}
        expanded={view === 'week'}
        onToggle={() => {
          setPhase(null);
          setView(view === 'week' ? 'overview' : 'week');
        }}
      />
      <div className="plan-today">
        <WeekHighlight
          day={defaultDay}
          today={today}
          race={RaceLink ? weekRaces[0] : undefined}
          phase={phase}
          onPhase={showPhase}
          empty={!workouts.length}
          onAdd={() => setEditor({ kind: 'add', day: defaultDay.day })}
          onInspect={(id) => {
            pick(defaultDay.day, id);
            inspect(id);
          }}
        />
        {current.date ? (
          <Button asChild>
            <a href={calendarAddressForDate(current.date)}>
              Open week in Calendar <ArrowUpRight size={16} />
            </a>
          </Button>
        ) : (
          <Button onClick={() => onEdit(plan)}>Set start date</Button>
        )}
      </div>
      {view === 'week' && (
        <section aria-label="Week workouts" id="plan-workouts" ref={workoutPanel} tabIndex={-1}>
          <header className="season-line">
            <h2>Week {week} workouts</h2>
            <div className="week-tools">
              <Button variant="ghost" aria-pressed={agenda} onClick={() => setAgenda(!agenda)}>
                List view
              </Button>
              <Button
                variant="outline"
                onClick={() => setEditor({ kind: 'add', day: selectedDay.day })}
              >
                <Plus size={16} /> Add workout
              </Button>
            </div>
          </header>
          {RaceLink &&
            weekRaces.map((r) => (
              <RaceLink key={r.id} {...workspace} selection={{ kind: 'plan-race', id: r.id }} />
            ))}
          <PlanSchedule
            key={`${plan.id}-${week}`}
            current={selectedDay}
            selected={selectedSession}
            onPick={pick}
            week={current}
            today={today}
            expanded={!agenda}
            onEditor={setEditor}
            onInspect={inspect}
          />
        </section>
      )}
      {(workouts.length > 0 || phases.length > 0 || races.length > 0) && (
        <TrainingTimeline
          plan={plan}
          weeks={weeks}
          current={current}
          today={today}
          phases={phases}
          onWeek={showWeek}
          onPhase={showPhase}
          expanded={view === 'phases'}
          onToggle={() => {
            if (view === 'phases') {
              setPhase(null);
              setView('overview');
            } else showPhase(phase?.id ?? null);
          }}
        />
      )}
      {!workouts.length && !phases.length && !races.length && start && view !== 'phases' && (
        <AddPhaseButton defaultStartDate={start} />
      )}
      {view === 'phases' && start && (
        <section id="plan-phases" aria-label="Phases and targets" tabIndex={-1} ref={phasePanel}>
          <div className="season-line">
            <h2>Phases &amp; targets</h2>
            <AddPhaseButton defaultStartDate={nextPhaseStart(start, phases)} />
          </div>
          <PhasePlanner
            phases={phases}
            plan={plan}
            weeks={weeks}
            current={current}
            selected={phaseSelection}
            onPhase={setPhase}
            onWeek={(n) => {
              showWeek(n);
              setView('week');
              requestAnimationFrame(() => revealPanel(workoutPanel.current));
            }}
          />
        </section>
      )}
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

function WeekSummary({
  current,
  todayWeek,
  count,
  onToday,
  showWeek,
  onPhase,
  expanded,
  onToggle,
}: {
  current: PlanWeek;
  todayWeek: number;
  count: number;
  onToday: () => void;
  showWeek: (week: number) => void;
  onPhase: (id: string, target?: boolean) => void;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { week, date, days, phase, completed } = current;
  const end = days.at(-1)!;
  return (
    <>
      <div className="week-navigation">
        <h2 aria-live="polite">
          Week {week} <span>of {count}</span>
        </h2>
        <div>
          <Button
            variant="outline"
            aria-label="Previous plan week"
            disabled={week === 1}
            onClick={() => showWeek(week - 1)}
          >
            <ChevronLeft size={17} />
          </Button>
          {todayWeek ? (
            <Button
              variant="outline"
              aria-current={week === todayWeek ? 'date' : undefined}
              onClick={onToday}
            >
              Today
            </Button>
          ) : (
            <Button variant="outline" disabled={week === 1} onClick={() => showWeek(1)}>
              Start
            </Button>
          )}
          <Button
            variant="outline"
            aria-label="Next plan week"
            disabled={week === count}
            onClick={() => showWeek(week + 1)}
          >
            <ChevronRight size={17} />
          </Button>
        </div>
      </div>
      <div className="week-dates">
        {date && end.date
          ? `${date.slice(0, 7) === end.date.slice(0, 7) ? Number(date.slice(-2)) : dateLabel(date)}–${dateLabel(end.date)}`
          : `Days ${days[0]!.day}–${end.day} · Unscheduled`}
        {phase && (
          <>
            <span>·</span>
            <Button variant="unstyled" onClick={() => onPhase(phase.id)}>
              {phase.name}
              <ChevronDown size={14} />
            </Button>
          </>
        )}
      </div>
      <WeekVolume current={current} onTarget={(id) => onPhase(id, true)} />
      <div className="week-status">
        <span>
          {completed ? <CircleCheck size={16} /> : <CalendarDays size={16} />}
          {sessionSummary(current)}
        </span>
        <Button
          variant="unstyled"
          aria-expanded={expanded}
          aria-controls={expanded ? 'plan-workouts' : undefined}
          onClick={onToggle}
        >
          Week workouts <ChevronDown size={15} />
        </Button>
      </div>
    </>
  );
}

function sessionSummary({ sessions, completed, planned, recorded }: PlanWeek) {
  return [
    planned.sessions ? `${completed} of ${planned.sessions} complete` : 'No planned sessions',
    ...(['partial', 'skipped'] as const).map((key) => {
      const n = sessions.filter((w) => w.kind !== 'rest' && w.completion?.status === key).length;
      return n ? `${n} ${key}` : null;
    }),
    planned.missing
      ? `${planned.missing} missing planned ${planned.missing === 1 ? 'duration' : 'durations'}`
      : null,
    recorded?.missing
      ? `${recorded.missing} missing recorded ${recorded.missing === 1 ? 'duration' : 'durations'}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function WeekVolume({ current, onTarget }: { current: PlanWeek; onTarget: (id: string) => void }) {
  const { weekStartsOn } = useWorkspace();
  const { phase, date, recorded, planned } = current;
  const range =
    phase && date && date === startOfWeek(date, weekStartsOn)
      ? weekTargets([phase], date)?.weeklyDurationSeconds
      : null;
  const missing = !!recorded?.missing || !!planned.missing;
  const progress =
    recorded?.seconds != null && !missing && planned.seconds
      ? Math.min(100, (100 * recorded.seconds) / planned.seconds)
      : null;
  return (
    <>
      <div className="week-volume">
        <div className="volume-reading" aria-live="polite" aria-atomic="true">
          {recorded && (
            <>
              <strong>{recorded.seconds === null ? 'Unknown' : duration(recorded.seconds)}</strong>{' '}
              recorded
              {planned.sessions ? (missing ? ' · ' : ' of ') : ''}
            </>
          )}
          {planned.sessions > 0 && (
            <>
              <b>{planned.seconds === null ? 'Unknown' : duration(planned.seconds)}</b> planned
            </>
          )}
        </div>
        {phase && range && (
          <Button variant="unstyled" onClick={() => onTarget(phase.id)}>
            Target {targetRangeLabel(range, duration)} <ChevronRight size={14} />
          </Button>
        )}
      </div>
      {progress !== null && (
        <div className="week-progress" aria-hidden="true">
          <div style={{ width: `${progress}%` }} />
        </div>
      )}
    </>
  );
}

function WeekHighlight({
  day,
  today,
  phase,
  race,
  onPhase,
  empty,
  onAdd,
  onInspect,
}: {
  day: PlanWeek['days'][number];
  today: string;
  phase: PlanWeek['phase'];
  race?: TrainingEvent;
  onPhase: (id: string) => void;
  empty: boolean;
  onAdd: () => void;
  onInspect: (id: string) => void;
}) {
  const label = day.date
    ? dateLabel(day.date, { weekday: 'short', day: 'numeric', month: 'short' })
    : `Day ${day.day}`;
  const isToday = day.date === today;
  if (!isToday && !empty && race)
    return (
      <div>
        <small>
          Race · {dateLabel(race.date, { weekday: 'short', day: 'numeric', month: 'short' })}
        </small>
        <Button asChild variant="unstyled">
          <a href={`/races?race=${race.id}&tab=overview`}>
            <Flag size={16} />
            <strong>{race.title}</strong>
            <ArrowUpRight size={16} />
          </a>
        </Button>
      </div>
    );
  if (!isToday && !empty && phase?.focus)
    return (
      <div>
        <small>{phase.name} · Week focus</small>
        <Button variant="unstyled" onClick={() => onPhase(phase.id)}>
          <Layers size={16} />
          <strong>{phase.focus}</strong>
          <ChevronRight size={16} />
        </Button>
      </div>
    );
  return (
    <div>
      <small>
        {isToday && 'Today · '}
        {label}
      </small>
      {day.workouts.length ? (
        day.workouts.map((w) => (
          <Button
            key={w.id}
            variant="unstyled"
            title={w.kind === 'rest' || w.completion ? 'Review' : 'Review / log'}
            onClick={() => onInspect(w.id)}
          >
            <SessionIcon workout={w} />
            <span>
              <strong>{w.title}</strong>
              {w.kind !== 'rest' && (
                <>
                  {' '}
                  · <SessionStats workout={w} />
                </>
              )}
            </span>
            {w.completion && <SessionStatus workout={w} />}
            <span className="sr-only">
              {w.kind === 'rest' || w.completion ? 'Review' : 'Review / log'}
            </span>
            <ChevronRight size={16} />
          </Button>
        ))
      ) : (
        <Button variant="unstyled" onClick={onAdd}>
          <Plus size={16} />
          {empty ? 'Add first workout' : isToday ? 'Add a session today' : 'Add a workout'}
        </Button>
      )}
    </div>
  );
}
