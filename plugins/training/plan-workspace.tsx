import type { Plan, TrainingEvent } from '@athlete-panel/contracts';
import {
  Button,
  NativeSelect,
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
import { useState } from 'react';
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
import type { SessionEditor } from './plan-session';
import './plan-workspace.css';

const views = ['overview', 'week', 'phases'] as const;
function readAddress() {
  const url = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  return { id: url.get('focus'), week: Number(url.get('week')) };
}
export function PlanWorkspace({ onDetails }: { onDetails: (id: string) => void }) {
  const workspace = useWorkspace();
  const { data, slots } = workspace;
  const today = todayInTimeZone(data.profile?.timezone);
  const plans = sortPlans(data.plans, today);
  const [focus, setFocus] = useState(readAddress);
  const plan = plans.find((p) => p.id === focus.id) ?? activePlan(plans, today) ?? plans[0]!;
  const [view, setView] = useTabInAddress(views);
  const [phaseId, setPhase] = useState<string | null>(null);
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
  function choose(p: Plan, n: number) {
    setFocus({ id: p.id, week: n });
    setPhase(null);
    const url = new URL(window.location.href);
    url.searchParams.set('focus', p.id);
    if (n) url.searchParams.set('week', String(n));
    else url.searchParams.delete('week');
    window.history.replaceState(window.history.state, '', url);
  }
  function showWeek(n: number) {
    choose(plan, n);
    if (view === 'phases') setView('week');
  }
  const close = () => setEditor(null);
  return (
    <div className="season-workspace plan-workspace">
      <PlanHeader
        plan={plan}
        plans={plans}
        current={current}
        today={today}
        end={end}
        count={weeks.length}
        goal={RaceLink ? goal : undefined}
        onPlan={(id) =>
          choose(
            plans.find((p) => p.id === id)!,
            0,
          )
        }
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
              onPhase={setPhase}
              onWeek={showWeek}
            />
          ) : (
            <>
              {view === 'overview' && (
                <VolumeChart weeks={weeks} current={current} onWeek={showWeek} />
              )}
              <WeekSummary
                current={current}
                todayWeek={todayWeek}
                count={weeks.length}
                showWeek={showWeek}
                compact={view === 'week'}
                onPhases={() => setView('phases')}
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
                week={current}
                today={today}
                expanded={view === 'week'}
                onExpand={() => setView('week')}
                onEditor={setEditor}
                onInspect={inspect}
              />
              {view === 'overview' && <PlanTimeline plan={plan} />}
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
        <WorkoutEditor defaultPlan={plan} defaultDay={editor.day} onClose={close} />
      )}
      {editor?.kind === 'edit' && <WorkoutEditor workout={editor.workout} onClose={close} />}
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
  showWeek,
  compact,
  onPhases,
}: {
  current: PlanWeek;
  todayWeek: number;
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
            <Button variant="outline" onClick={() => showWeek(todayWeek)}>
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
          </dd>
        </div>
        <div>
          <dt>
            <Target />
            Weekly target
          </dt>
          <dd>
            {target ? (
              <WeekTarget phase={phase} weekStart={date} />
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
  plans,
  current,
  today,
  end,
  count,
  goal,
  onPlan,
  phases,
  setEditor,
}: {
  plan: Plan;
  plans: Plan[];
  current: PlanWeek;
  today: string;
  end: string | null;
  count: number;
  goal?: TrainingEvent;
  onPlan: (id: string) => void;
  phases: boolean;
  setEditor: (editor: SessionEditor) => void;
}) {
  const { date, week, days } = current;
  const start = plan.startDate;
  return (
    <header className="season-hero">
      <div>
        <div className="season-picker">
          <h2>{plan.title}</h2>
          <ChevronDown size={20} />
          <NativeSelect
            aria-label="Select training plan"
            value={plan.id}
            onChange={(event) => onPlan(event.target.value)}
          >
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} · {p.startDate ?? 'Unscheduled'}
              </option>
            ))}
          </NativeSelect>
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
        <Button
          aria-label="Add workout"
          onClick={() =>
            setEditor({ kind: 'add', day: (days.find((d) => d.date === today) ?? days[0]!).day })
          }
        >
          <Plus size={16} />
          <span>Add workout</span>
        </Button>
      )}
    </header>
  );
}
