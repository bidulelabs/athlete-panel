'use client';
import { LibraryButton } from './files-ui';

import {
  sportSelectionLabel,
  type Period,
  type Plan,
  type Workout,
} from '@athlete-panel/contracts';
import {
  Button,
  calendarAddressForDate,
  dateLabel,
  duration,
  distance,
  EmptyState,
  ErrorMessage,
  Field,
  Input,
  MarkdownContent,
  markdownToPlainText,
  Modal,
  PageHeader,
  Popover,
  PopoverTrigger,
  PopoverContent,
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  requestId,
  SportIcon,
  startOfWeek,
  SubmitButton,
  Textarea,
  useAction,
  useDraftNavigation,
  useConfirm,
  useWorkspace,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  BookOpen,
  Ellipsis,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Layers,
  Moon,
  Plus,
  Trash2,
} from 'lucide-react';
import { Fragment, useState, useRef, type ReactNode } from 'react';

import { mutate, WorkoutEditor, WorkoutInspector, useInspectedWorkout } from './editors';
import { addDays, todayInTimeZone } from './dates';
import { planDeleteQuestion } from './delete-questions';
import { planWeeks, plannedDuration, weekToOpen } from './plan-workouts';
import { prescriptionPreview } from './prescription';
import { TrainingHistory } from './history';
import { AddPhaseButton, PhaseBlock } from './phases';
import { PlanWorkspace, usePlanFocus } from './plan-workspace';
import { daysFrom } from './phase-targets';
import {
  movePhase,
  phaseWeekRows,
  planPhases,
  planPhasesOnMove,
  planSections,
} from './plan-phases';
import { CalendarWeekTarget, WeekTarget } from './phase-weeks';
import './plans.css';
function PhasesOnMove({ plan, startDate }: { plan: Plan; startDate: string }) {
  const { data } = useWorkspace();
  const { onlyThisPlan, shared } = planPhasesOnMove(plan, data.plans, data.periods);
  if (!plan.startDate || startDate === plan.startDate || (!onlyThisPlan.length && !shared.length))
    return null;
  const names = (phases: Period[]) => phases.map((phase) => `“${phase.name}”`).join(', ');
  const sharedNotice = shared.map(({ phase, plans }) => (
    <p key={phase.id} role="status" className="phase-dropped-weeks">
      “{phase.name}” is shared with {plans.map((other) => `“${other.title}”`).join(', ')} and stays
      on its dates.
    </p>
  ));
  if (!startDate)
    return (
      <p role="status" className="phase-dropped-weeks">
        Phases and their weekly targets stay on their dates. An unscheduled plan shows no phase.
      </p>
    );
  const dropped = onlyThisPlan.flatMap(
    (phase) => movePhase(phase, daysFrom(plan.startDate!, startDate)).droppedEditedWeeks,
  );
  return (
    <fieldset className="phase-target">
      <legend>Phases and weekly targets</legend>
      {onlyThisPlan.length > 0 && (
        <>
          <label className="checkbox-row">
            <input type="radio" name="phases" value="keep" defaultChecked />
            Keep {names(onlyThisPlan)} on {onlyThisPlan.length === 1 ? 'its' : 'their'} dates
          </label>
          <label className="checkbox-row">
            <input type="radio" name="phases" value="move" />
            Move {names(onlyThisPlan)} with the plan
          </label>
          {dropped.length > 0 && (
            <p role="status" className="phase-dropped-weeks">
              Moving drops the edited {dropped.length === 1 ? 'week' : 'weeks'} of{' '}
              {dropped.map((monday) => dateLabel(monday)).join(', ')}, outside the moved phase.
            </p>
          )}
        </>
      )}
      {sharedNotice}
    </fieldset>
  );
}

function PlanEditor({
  plan,
  defaultStartDate = '',
  defaultTitle = '',
  onCreated,
  onClose,
}: {
  plan?: Plan;
  defaultStartDate?: string;
  defaultTitle?: string;
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const { data, request } = useWorkspace();
  const action = useAction();
  const [key] = useState(requestId);
  const [newId] = useState(requestId);
  const [startDate, setStartDate] = useState(plan?.startDate ?? defaultStartDate);
  const [dirty, setDirty] = useState(false);
  useDraftNavigation(() => dirty, action.busy);
  return (
    <Modal
      open
      onClose={onClose}
      title={plan ? 'Edit training plan' : 'Create a training plan'}
      description="Give your sessions a starting point. You can schedule the plan later."
    >
      <form
        onChange={() => setDirty(true)}
        className="dialog-body"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const values = {
            title: String(form.get('title')),
            startDate: form.get('startDate') ? String(form.get('startDate')) : null,
            description: String(form.get('description')),
          };
          const movedPhases =
            plan?.startDate && values.startDate && form.get('phases') === 'move'
              ? planPhasesOnMove(plan, data.plans, data.periods).onlyThisPlan.map((phase) => ({
                  action: 'period.update' as const,
                  id: phase.id,
                  expectedRevision: phase.revision,
                  values: movePhase(phase, daysFrom(plan.startDate!, values.startDate!)).values,
                }))
              : [];
          void action.run(
            () =>
              mutate(
                request,
                [
                  plan
                    ? {
                        action: 'plan.update',
                        id: plan.id,
                        expectedRevision: plan.revision,
                        values,
                      }
                    : { action: 'plan.create', values: { ...values, id: newId } },
                  ...movedPhases,
                ],
                key,
              ),
            () => {
              onClose();
              if (!plan) onCreated(newId);
            },
          );
        }}
      >
        <Field label="Plan title">
          <Input
            required
            name="title"
            onInput={(event) => {
              const input = event.currentTarget;
              input.setCustomValidity(
                input.value && !input.value.trim()
                  ? 'Enter a title with at least one visible character.'
                  : '',
              );
            }}
            maxLength={255}
            defaultValue={plan?.title ?? defaultTitle}
            placeholder="e.g. Autumn endurance block"
          />
        </Field>
        <Field label="Start date" hint="Leave blank to build an unscheduled plan.">
          <Input
            name="startDate"
            type="date"
            defaultValue={plan?.startDate ?? defaultStartDate}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </Field>
        {plan && <PhasesOnMove plan={plan} startDate={startDate} />}
        <Field label="Description" hint="Markdown supported">
          <Textarea
            name="description"
            maxLength={20000}
            rows={3}
            defaultValue={plan?.description ?? ''}
            placeholder="Goals, focus, and training approach…"
          />
        </Field>
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button variant="outline" type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton busy={action.busy}>{plan ? 'Save plan' : 'Create plan'}</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}

function DurationSummary({ workouts }: { workouts: Workout[] }) {
  const total = plannedDuration(workouts);
  if (!total.sessions) return null;
  return (
    <span>
      {total.seconds === null
        ? 'Duration not set'
        : `${duration(total.seconds)} ${total.missing ? 'known' : 'planned'}`}
      {total.missing > 0 && total.seconds !== null ? ` · ${total.missing} without duration` : ''}
    </span>
  );
}

function PlanMeta({ plan, workouts }: { plan: Plan; workouts: Workout[] }) {
  const total = plannedDuration(workouts);
  return (
    <span className="plans-meta">
      <span>
        {plan.startDate
          ? `Starts ${dateLabel(plan.startDate, { day: 'numeric', month: 'short', year: 'numeric' })}`
          : 'Unscheduled'}
      </span>
      <span>
        {total.sessions} {total.sessions === 1 ? 'workout' : 'workouts'}
        {total.rests ? ` · ${total.rests} ${total.rests === 1 ? 'rest day' : 'rest days'}` : ''}
      </span>
    </span>
  );
}

function WorkoutSummary({ workout }: { workout: Workout }) {
  const { data } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const rest = workout.kind === 'rest';
  const exerciseCount = workout.exercises?.length ?? 0;
  const preview = prescriptionPreview(workout.steps, units);
  return (
    <>
      <span className="plans-session-meta">
        <span>{rest ? 'Rest day' : sportSelectionLabel(workout)}</span>
        {!rest && (
          <span>
            {workout.durationSeconds === null
              ? 'Duration not set'
              : duration(workout.durationSeconds)}
          </span>
        )}
        {workout.distanceMeters !== null && <span>{distance(workout.distanceMeters, units)}</span>}
        {workout.plannedElevationGainMeters != null && (
          <span>
            {Math.round(workout.plannedElevationGainMeters * (units === 'imperial' ? 3.28084 : 1))}{' '}
            {units === 'imperial' ? 'ft' : 'm'} ascent
          </span>
        )}
        {exerciseCount > 0 && (
          <span>
            {exerciseCount} {exerciseCount === 1 ? 'exercise' : 'exercises'}
          </span>
        )}
      </span>
      {(preview || workout.notes) && (
        <span className="plans-session-preview">
          {preview || markdownToPlainText(workout.notes)}
        </span>
      )}
    </>
  );
}

function PlanWeek({
  plan,
  week,
  days,
  target,
  open,
  onToggle,
  onOpen,
  onEdit,
}: {
  plan: Plan;
  week: number;
  days: ReturnType<typeof planWeeks>[number]['days'];
  target?: ReactNode;
  open: boolean;
  onToggle: () => void;
  onOpen: (workout: Workout) => void;
  onEdit: (workout: Workout) => void;
}) {
  const shownDays = open ? days : [];
  return (
    <section className="plans-week" aria-label={`Week ${week}`}>
      <header className="plans-week-heading">
        <h4>
          <Button
            variant="unstyled"
            className="plans-week-toggle"
            aria-expanded={open}
            onClick={onToggle}
          >
            <ChevronDown size={15} aria-hidden="true" />
            Week {week}
          </Button>
        </h4>
        <span>
          {plan.startDate
            ? `${dateLabel(addDays(plan.startDate, (week - 1) * 7))} – ${dateLabel(addDays(plan.startDate, week * 7 - 1), { day: 'numeric', month: 'short', year: 'numeric' })}`
            : `Days ${(week - 1) * 7 + 1}–${week * 7}`}
        </span>
        <div className="plans-week-totals">
          <DurationSummary workouts={days.flatMap(([, entries]) => entries)} />
          {target}
        </div>
      </header>
      {shownDays.map(([day, entries]) => (
        <div className="plans-day" key={day}>
          <h5 className="plans-day-label">
            <span>Day {day}</span>
            {plan.startDate && (
              <a href={calendarAddressForDate(addDays(plan.startDate, day - 1))}>
                {dateLabel(addDays(plan.startDate, day - 1), {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                })}
              </a>
            )}
          </h5>
          <div className="plans-day-sessions">
            {entries.map((workout) => (
              <div className="plans-session" key={workout.id}>
                <Button
                  variant="unstyled"
                  className="plans-session-open"
                  aria-label={`Open ${workout.title}`}
                  onClick={() => onOpen(workout)}
                >
                  {workout.kind === 'rest' ? (
                    <Moon size={18} />
                  ) : (
                    <SportIcon sport={workout.sport} size={18} />
                  )}
                  <span className="plans-session-copy">
                    <strong>{workout.title}</strong>
                    <WorkoutSummary workout={workout} />
                    {workout.completion && (
                      <span className="plans-session-status">{workout.completion.status}</span>
                    )}
                  </span>
                  <ChevronRight size={16} className="plans-chevron" />
                </Button>
                <Button
                  variant="ghost"
                  className="plans-edit-workout"
                  aria-label={`Edit ${workout.title}`}
                  onClick={() => onEdit(workout)}
                >
                  <Edit3 size={14} />
                  <span>Edit</span>
                </Button>
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function PlanDetails({
  plan,
  onClose,
  onEdit,
}: {
  plan: Plan;
  onClose: () => void;
  onEdit: () => void;
}) {
  const { data, request, weekStartsOn } = useWorkspace();
  const confirm = useConfirm();
  const action = useAction();
  const [adding, setAdding] = useState(false);
  const [workoutEdit, setWorkoutEdit] = useState<Workout | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [chosenWeeks, setChosenWeeks] = useState<Record<number, boolean>>({});
  const workouts = data.workouts.filter(
    (workout) => workout.schedule.kind === 'plan' && workout.schedule.planId === plan.id,
  );
  const { selected, onDraftChange } = useInspectedWorkout(workouts, selectedId, setSelectedId);
  const weeks = planWeeks(workouts);
  const phases = planPhases(plan, data.plans, data.periods);
  const openWeek = weekToOpen(
    weeks.map(({ week }) => week),
    plan.startDate,
    todayInTimeZone(data.profile?.timezone),
  );
  const weekIsOpen = (week: number) => chosenWeeks[week] ?? week === openWeek;
  const sections = planSections(
    phases,
    plan,
    weeks.map(({ week }) => week),
  );
  return (
    <Modal
      open
      wide
      className="plans-dialog"
      title={plan.title}
      onClose={onClose}
      closeLabel="Close training plan"
      afterClose={() => {
        // A resize can replace the original popover trigger with a sheet trigger.
        if (document.activeElement === document.body)
          document
            .querySelector<HTMLButtonElement>('.plans-page .plan-title')
            ?.focus({ preventScroll: true });
      }}
      focusHeading
    >
      <div className="plans-dialog-scroll">
        <div className="plans-overview">
          <PlanMeta plan={plan} workouts={workouts} />
          <div className="plans-actions" role="group" aria-label="Plan actions">
            <Button onClick={() => setAdding(true)}>
              <Plus size={16} />
              Add workout
            </Button>
            <Button variant="outline" onClick={onEdit}>
              <Edit3 size={15} />
              Edit plan
            </Button>
            <Button
              variant="ghost"
              disabled={action.busy}
              onClick={async () => {
                if (
                  await confirm(
                    `Duplicate “${plan.title}”? The copy will be unscheduled and will not include completion history.${phases.length ? ' Phases and their weekly targets stay on their dates and are not copied; the copy shows the phases on its own dates once scheduled.' : ''}`,
                    'Duplicate plan',
                  )
                )
                  void action.run(() =>
                    mutate(request, [
                      {
                        action: 'plan.duplicate',
                        id: plan.id,
                        expectedRevision: plan.revision,
                        values: { title: `${plan.title} (copy)`, startDate: null },
                      },
                    ]),
                  );
              }}
            >
              <Copy size={15} />
              Duplicate
            </Button>
            <Button
              variant="ghost"
              disabled={action.busy}
              onClick={async () => {
                if (await confirm(planDeleteQuestion(data, plan, workouts), 'Delete plan'))
                  void action.run(
                    () =>
                      mutate(request, [
                        { action: 'plan.delete', id: plan.id, expectedRevision: plan.revision },
                      ]),
                    onClose,
                  );
              }}
            >
              <Trash2 size={15} />
              Delete
            </Button>
          </div>
          <ErrorMessage error={action.error} />
          {plan.description && (
            <section className="plans-description" aria-label="Plan description">
              <h3>About this plan</h3>
              <MarkdownContent source={plan.description} />
            </section>
          )}
        </div>
        <div className="plans-schedule">
          <div className="plans-schedule-heading">
            <h3>Workouts</h3>
            <span>Weeks from the plan’s first day</span>
            {plan.startDate && (
              <AddPhaseButton
                defaultStartDate={
                  phases.length ? addDays(phases.at(-1)!.endDate, 1) : plan.startDate
                }
              />
            )}
          </div>
          {!weeks.length ? (
            <div className="plans-empty">
              <p>No workouts yet. Add the first session to start building this plan.</p>
              <Button variant="outline" onClick={() => setAdding(true)}>
                <Plus size={16} />
                Add first workout
              </Button>
            </div>
          ) : null}
          {sections.map(({ phase, weeks: sectionWeeks }) => {
            const planWeekSection = (week: number, target?: ReactNode) => (
              <PlanWeek
                key={week}
                plan={plan}
                week={week}
                days={weeks.find((entry) => entry.week === week)?.days ?? []}
                target={target}
                open={weekIsOpen(week)}
                onToggle={() => setChosenWeeks({ ...chosenWeeks, [week]: !weekIsOpen(week) })}
                onOpen={(workout) => setSelectedId(workout.id)}
                onEdit={setWorkoutEdit}
              />
            );
            if (!phase)
              return (
                <Fragment key={`weeks-${sectionWeeks[0]}`}>
                  {sectionWeeks.map((week) => planWeekSection(week))}
                </Fragment>
              );
            const rows = phaseWeekRows(phase, plan, data.plans, sectionWeeks, (date) =>
              startOfWeek(date, weekStartsOn),
            );
            return (
              <PhaseBlock key={phase.id} phase={phase}>
                {rows.map(({ firstDay, planWeek, targetWeekStart }) => {
                  const target = targetWeekStart && (
                    <WeekTarget phase={phase} weekStart={targetWeekStart} />
                  );
                  return planWeek === null ? (
                    <CalendarWeekTarget key={firstDay} phase={phase} weekStart={firstDay} />
                  ) : (
                    planWeekSection(planWeek, target)
                  );
                })}
              </PhaseBlock>
            );
          })}
        </div>
      </div>
      {selected && (
        <WorkoutInspector
          key={selected.id}
          workout={selected}
          onDraftChange={onDraftChange}
          onClose={() => setSelectedId(null)}
          alwaysOverlay
        />
      )}
      {adding && <WorkoutEditor defaultPlan={plan} onClose={() => setAdding(false)} />}
      {workoutEdit && <WorkoutEditor workout={workoutEdit} onClose={() => setWorkoutEdit(null)} />}
    </Modal>
  );
}

function PlanLibrary({
  selection,
  onDetails,
  onCreate,
}: {
  selection: ReturnType<typeof usePlanFocus>;
  onDetails: (id: string) => void;
  onCreate: () => void;
}) {
  const { plans, plan, choose } = selection;
  const [open, setOpen] = useState(false);
  const { data, isMobile } = useWorkspace();
  const [query, search] = useState('');
  const after = useRef<(() => void) | null>(null);
  const matching = plans.filter((item) =>
    item.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  function closeThen(fn: () => void) {
    after.current = fn;
    setOpen(false);
  }
  function restore() {
    const next = after.current;
    after.current = null;
    search('');
    if (next) requestAnimationFrame(next);
  }
  const trigger = (
    <Button variant="unstyled" className="plan-title" aria-label={`Your plans, ${plan?.title}`}>
      <span>{plan?.title}</span> <ChevronDown size={16} />
    </Button>
  );
  const library = (
    <div className="plans-list">
      {plans.length > 5 && (
        <Input
          type="search"
          aria-label="Search plans"
          placeholder="Search plans"
          value={query}
          onChange={(event) => search(event.target.value)}
        />
      )}
      <div className="library-rows">
        {matching.map((item) => (
          <div
            key={item.id}
            className="plans-list-row"
            data-current={item.id === plan?.id || undefined}
          >
            <Button
              variant="unstyled"
              className="plans-list-copy"
              aria-label={`Switch to ${item.title}`}
              aria-current={item.id === plan?.id || undefined}
              onClick={() =>
                closeThen(() => {
                  if (item.id !== plan?.id) choose(item.id, 0, true);
                })
              }
            >
              <strong>{item.title}</strong>
              {item.id === plan?.id && <span className="plan-current">Selected</span>}
              {item.description && (
                <span className="plans-list-description">
                  {markdownToPlainText(item.description)}
                </span>
              )}
              <PlanMeta
                plan={item}
                workouts={data.workouts.filter(
                  (w) => w.schedule.kind === 'plan' && w.schedule.planId === item.id,
                )}
              />
            </Button>
            <Button
              variant="ghost"
              aria-label={`Open ${item.title}`}
              onClick={() => closeThen(() => onDetails(item.id))}
            >
              Details <ChevronRight size={14} />
            </Button>
          </div>
        ))}
        {!matching.length && <p role="status">No matching plans.</p>}
      </div>
      <Button variant="outline" onClick={() => closeThen(onCreate)}>
        <Plus size={15} />
        Create plan
      </Button>
    </div>
  );
  return isMobile ? (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        side="bottom"
        className="plan-library"
        onOpenAutoFocus={(event) => {
          // Start on the active plan without raising the phone keyboard for search.
          const current = (event.target as HTMLElement).querySelector<HTMLButtonElement>(
            '.plans-list-copy[aria-current="true"]',
          );
          if (current) {
            event.preventDefault();
            current.focus();
          }
        }}
        aria-describedby={undefined}
        onCloseAutoFocus={restore}
      >
        <SheetTitle>Your plans</SheetTitle>
        {library}
      </SheetContent>
    </Sheet>
  ) : (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        className="plan-library"
        aria-label="Your plans"
        align="start"
        collisionPadding={14}
        onCloseAutoFocus={restore}
      >
        <h2>Your plans</h2>
        {library}
      </PopoverContent>
    </Popover>
  );
}

function PlanActions({ onDetails, onCreate }: { onDetails: () => void; onCreate: () => void }) {
  const [open, setOpen] = useState(false);
  function closeThen(action: () => void) {
    setOpen(false);
    requestAnimationFrame(action);
  }
  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Plan actions" title="Plan actions">
          <Ellipsis />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="plan-actions" aria-label="Plan actions">
        <Button variant="ghost" onClick={() => closeThen(onDetails)}>
          <BookOpen /> Plan details
        </Button>
        <TrainingHistory />
        <LibraryButton />
        <Button variant="ghost" onClick={() => closeThen(onCreate)}>
          <Plus /> Create plan
        </Button>
      </PopoverContent>
    </Popover>
  );
}

export default function TrainingPage({ data }: PluginPageProps) {
  const selection = usePlanFocus();
  const [newPlanFromAddress, setNewPlanFromAddress] = useState(() => {
    const address =
      typeof window === 'undefined' ? null : new URLSearchParams(window.location.search);
    return address?.has('create')
      ? {
          startDate: address.get('startDate') ?? undefined,
          title: address.get('title') ?? undefined,
        }
      : null;
  });
  const [editing, setEditing] = useState<Plan | 'new' | null>(newPlanFromAddress ? 'new' : null);
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('plan'),
  );
  const selected = data.plans.find((plan) => plan.id === selectedId);
  return (
    <div className="plans-page">
      {selection.plan ? (
        <header className="plan-toolbar">
          <h1 className="sr-only">Training plans</h1>
          <PlanLibrary
            selection={selection}
            onDetails={setSelectedId}
            onCreate={() => setEditing('new')}
          />
          <PlanActions
            onDetails={() => setSelectedId(selection.plan!.id)}
            onCreate={() => setEditing('new')}
          />
        </header>
      ) : (
        <PageHeader
          title="Training plans"
          description="Build a block, schedule it, and adjust as you go."
          actions={
            <>
              <LibraryButton />
              <TrainingHistory />
              <Button onClick={() => setEditing('new')}>
                <Plus size={16} /> Create plan
              </Button>
            </>
          }
        />
      )}
      {!data.plans.length ? (
        <EmptyState
          icon={<Layers size={26} />}
          title="Start with a training block"
          action={
            <Button onClick={() => setEditing('new')}>
              <Plus size={16} />
              Create your first plan
            </Button>
          }
        >
          Organize workouts into a plan. Set its start date whenever you’re ready.
        </EmptyState>
      ) : (
        <PlanWorkspace key={selection.plan?.id} selection={selection} onEdit={setEditing} />
      )}
      {selected && (
        <PlanDetails
          key={selected.id}
          plan={selected}
          onClose={() => {
            if (new URLSearchParams(window.location.search).has('plan'))
              window.history.replaceState(window.history.state, '', window.location.pathname);
            setSelectedId(null);
          }}
          onEdit={() => setEditing(selected)}
        />
      )}
      {editing && (
        <PlanEditor
          onCreated={(id) => selection.choose(id, 0, true)}
          plan={editing === 'new' ? undefined : editing}
          defaultStartDate={newPlanFromAddress?.startDate}
          defaultTitle={newPlanFromAddress?.title}
          onClose={() => {
            if (newPlanFromAddress)
              window.history.replaceState(window.history.state, '', window.location.pathname);
            setNewPlanFromAddress(null);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
