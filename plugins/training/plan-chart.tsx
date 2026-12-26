import { PhaseObjectives } from './phase-objectives';
import type { Period, Plan } from '@athlete-panel/contracts';
import { Button, Modal, dateLabel, duration, startOfWeek, useWorkspace } from '@athlete-panel/ui';
import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, ChevronLeft, Flag, ChevronDown } from 'lucide-react';
import { type PlanWeek } from './plan-volume';
import { nextPlanStart, phaseWeekRows } from './plan-phases';
import { weekTargets } from './phase-targets';
import { WeekTarget } from './phase-weeks';
import { PhaseBlock } from './phases';
import { planWeekTimeline } from './season-timeline-positions';
import { markerLanes } from './marker-lanes';
import { PlanTimeline } from './plan-timeline';

function volumeLabel(total: { seconds: number | null; missing: number } | undefined) {
  if (!total) return '—';
  const time = total.seconds === null ? (total.missing ? 'Unknown' : '—') : duration(total.seconds);
  return total.missing ? `${time} · ${total.missing} missing` : time;
}
type WeekChoice = { weeks: PlanWeek[]; current: PlanWeek; onWeek: (n: number) => void };

export function TrainingTimeline({
  weeks,
  current,
  onWeek,
  phases,
  plan,
  today,
  onPhase,
  expanded,
  onToggle,
}: WeekChoice & {
  phases: Period[];
  plan: Plan;
  today: string;
  onPhase: (id: string) => void;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { data } = useWorkspace();
  const [dates, setDates] = useState(false);
  const [width, setWidth] = useState(0);
  const limit = Math.min(12, Math.max(1, Math.floor(width / 44)));
  const plot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = plot.current!;
    const size = () => setWidth(node.clientWidth);
    size();
    const observer = new ResizeObserver(size);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const offset = Math.floor((current.week - 1) / limit) * limit;
  function navigate(n: number) {
    const week = Math.max(1, Math.min(n, weeks.length));
    onWeek(week);
    requestAnimationFrame(() =>
      plot.current
        ?.querySelector<HTMLButtonElement>('.volume-week[aria-pressed=true]')
        ?.focus({ preventScroll: true }),
    );
  }
  const visible = weeks.slice(offset, offset + limit);
  const hasTime = visible.some((w) => w.planned.seconds != null || w.recorded?.seconds != null);
  const firstDay = visible[0]!.date;
  const end = weeks.at(-1)!.days.at(-1)!.date;
  const last = visible.at(-1)!.days.at(-1)!.date;
  const timeline =
    firstDay && end
      ? planWeekTimeline({
          firstDay,
          end,
          weekCount: visible.length,
          today,
          phases,
          next: nextPlanStart(plan, data.plans),
          races: data.events.filter((e) => e.kind === 'race'),
        })
      : null;
  const races = timeline?.raceMarks ?? [];
  return (
    <section className="volume-figure" aria-label="Training timeline">
      <header className="season-line">
        <h2>Training timeline</h2>
        <span className="volume-key">
          <span>Planned</span>
          <span>Recorded</span>
        </span>
      </header>
      {weeks.length > limit && (
        <div className="volume-pages">
          <Button
            variant="ghost"
            aria-label="Previous group of weeks"
            disabled={!offset}
            onClick={() => navigate(offset)}
          >
            <ChevronLeft size={16} />
          </Button>
          <span>
            Weeks {offset + 1}–{offset + visible.length} of {weeks.length}
          </span>
          <Button
            variant="ghost"
            aria-label="Next group of weeks"
            disabled={offset + limit >= weeks.length}
            onClick={() => navigate(offset + limit + 1)}
          >
            <ChevronRight size={16} />
          </Button>
        </div>
      )}
      {!hasTime && (
        <p className="volume-note">Add a duration to compare planned and recorded time.</p>
      )}
      <div className="volume-plot" ref={plot}>
        <RaceMarkers races={races} width={width} />
        <VolumeColumns
          weeks={weeks}
          current={current}
          visible={visible}
          today={today}
          hasTime={hasTime}
          races={races}
          onWeek={navigate}
        />
        {timeline && <PhaseBands bands={timeline.phaseBands} onPhase={onPhase} />}
      </div>
      {firstDay && last && (
        <footer>
          <Button
            variant="unstyled"
            onClick={() => setDates(true)}
            aria-haspopup="dialog"
            title="Season dates"
          >
            {dateLabel(firstDay)} –{' '}
            {dateLabel(last, { day: 'numeric', month: 'short', year: 'numeric' })}
            {races.length > 1 && ` · ${races.length} races`} <ChevronDown size={14} />
          </Button>
          <Button variant="unstyled" aria-expanded={expanded} onClick={onToggle}>
            Phases &amp; targets <ChevronRight size={15} />
          </Button>
        </footer>
      )}
      {dates && (
        <Modal open wide title="Season dates" onClose={() => setDates(false)}>
          <PlanTimeline
            plan={plan}
            end={end}
            selectedWeek={current.date}
            onPhase={(id) => {
              setDates(false);
              onPhase(id);
            }}
          />
        </Modal>
      )}
    </section>
  );
}

type Timeline = ReturnType<typeof planWeekTimeline>;

function RaceMarkers({ races, width }: { races: Timeline['raceMarks']; width: number }) {
  const { slots } = useWorkspace();
  const canOpenRace = slots.some((s) => s.id === 'race-course-link');
  // Fit each 44px action inside the plot before calculating collisions.
  // The dashed guides stay on the actual race dates, including the last boundary.
  const positions = races.map(({ left }) => {
    const inset = width ? (100 * 22) / width : 0;
    return Math.max(inset, Math.min(100 - inset, left));
  });
  const { lanes, marks } = markerLanes(
    positions,
    width,
    races.findIndex((r) => r.priority === 'A'),
  );
  return (
    <div className="timeline-marks" style={{ height: 44 * Math.min(3, lanes) }}>
      {marks.map(({ index, row, left }) => {
        if (row >= 3) return null;
        const r = races[index]!;
        const label = `${r.title}, ${dateLabel(r.date)}${r.priority ? ` · ${r.priority} race` : ''}`;
        const Tag = canOpenRace ? 'a' : 'span';
        return (
          <Tag
            key={r.id}
            role={canOpenRace ? undefined : 'img'}
            tabIndex={canOpenRace ? undefined : 0}
            aria-label={label}
            title={label}
            href={canOpenRace ? `/races?race=${r.id}&tab=overview` : undefined}
            className="timeline-mark"
            style={{ left: `${left}%`, bottom: 44 * row }}
          >
            <Flag size={16} />
            {r.priority && <b>{r.priority}</b>}
            <span
              data-side={left > 50 ? 'left' : 'right'}
              data-single={races.length === 1 || undefined}
              style={{ maxWidth: `calc(${Math.max(left, 100 - left)}cqw - 19px)` }}
            >
              <span>{r.title}</span> · {dateLabel(r.date)}
            </span>
          </Tag>
        );
      })}
    </div>
  );
}

function VolumeColumns({
  weeks,
  current,
  onWeek,
  visible,
  today,
  hasTime,
  races,
}: WeekChoice & {
  visible: PlanWeek[];
  today: string;
  hasTime: boolean;
  races: Timeline['raceMarks'];
}) {
  const ceiling = Math.max(
    1,
    ...weeks.flatMap((w) => [w.planned.seconds ?? 0, w.recorded?.seconds ?? 0]),
  );
  const interval = ceiling > 7200 ? 3600 : 900;
  const step = Math.ceil(ceiling / 4 / interval) * interval;
  const height = (seconds: number) => (100 * seconds) / (step * 4);
  return (
    <div className="volume-chart" data-timed={hasTime}>
      {hasTime &&
        [4, 3, 2, 1, 0].map((tick) => (
          <span className="volume-tick" key={tick} style={{ bottom: `${tick * 25}%` }}>
            {tick ? duration(tick * step) : '0'}
          </span>
        ))}
      {visible.map((w, index) => {
        const planned = w.planned.seconds,
          recorded = w.recorded?.seconds,
          next = visible[index + 1]?.planned.seconds;
        const label = `Week ${w.week} · Planned ${volumeLabel(w.planned)} · Recorded ${volumeLabel(w.recorded)}`;
        return (
          <Button
            key={w.week}
            variant="unstyled"
            className="volume-week"
            aria-label={label}
            aria-current={w.days.some((day) => day.date === today) ? 'date' : undefined}
            title={label}
            aria-pressed={w.week === current.week}
            tabIndex={w.week === current.week ? 0 : -1}
            onKeyDown={(event) => {
              const nextWeek = (
                {
                  ArrowLeft: w.week - 1,
                  ArrowRight: w.week + 1,
                  Home: 1,
                  End: weeks.length,
                } as Record<string, number>
              )[event.key];
              if (nextWeek !== undefined) {
                event.preventDefault();
                onWeek(nextWeek);
              }
            }}
            onClick={() => onWeek(w.week)}
          >
            {recorded != null && (
              <span className="volume-bar" style={{ height: `${height(recorded)}%` }} />
            )}
            {planned !== null && next != null && (
              <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
                <line
                  x1="0"
                  x2="100"
                  y1={100 - height(planned)}
                  y2={100 - height(next)}
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            )}
            {planned !== null && <i style={{ bottom: `${height(planned)}%` }} />}
            {planned === null && (
              <span className="volume-gap">{w.planned.missing ? '?' : '—'}</span>
            )}
            <span className="volume-number">W{w.week}</span>
          </Button>
        );
      })}
      {races.map((r) => (
        <span key={r.id} className="race-guide" style={{ left: `${r.left}%` }} />
      ))}
    </div>
  );
}

function PhaseBands({
  bands,
  onPhase,
}: {
  bands: Timeline['phaseBands'];
  onPhase: (id: string) => void;
}) {
  if (!bands.length) return null;
  return (
    <div className="volume-phases">
      {bands.map((band) => {
        const label = `${band.name} · ${dateLabel(band.startDate)} – ${dateLabel(band.endDate)}`;
        return (
          <Button
            key={band.id}
            variant="unstyled"
            title={label}
            aria-label={label}
            data-role={band.role}
            style={{ left: `${band.left}%`, width: `${band.width}%` }}
            onClick={() => onPhase(band.id)}
          >
            <span>{band.name}</span>
          </Button>
        );
      })}
    </div>
  );
}

export function PhasePlanner({
  plan,
  phases,
  selected,
  onPhase,
  weeks,
  current,
  onWeek,
}: WeekChoice & {
  plan: Plan;
  phases: Period[];
  selected: Period | undefined;
  onPhase: (id: string) => void;
}) {
  const { data, weekStartsOn } = useWorkspace();
  if (!selected) return <p>Add your first phase to set a focus and weekly targets.</p>;
  const rows = phaseWeekRows(
    selected,
    plan,
    data.plans,
    weeks.filter((w) => w.phase === selected && w.sessions.length).map((w) => w.week),
    (date) => startOfWeek(date, weekStartsOn),
  );
  const scale = Math.max(
    1,
    ...rows.flatMap((row) => [
      weekTargets([selected], row.firstDay)?.weeklyDurationSeconds?.max ?? 0,
      row.planWeek ? (weeks[row.planWeek - 1]?.planned.seconds ?? 0) : 0,
    ]),
  );
  return (
    <div className="season-split phase-planner">
      <section>
        <h2>Plan phases</h2>
        {phases.map((phase) => (
          <Button
            variant="unstyled"
            key={phase.id}
            className="phase-option"
            data-role={phase.role}
            aria-pressed={phase === selected}
            onClick={() => onPhase(phase.id)}
          >
            <span>
              <strong>{phase.name}</strong>
              <small>
                {dateLabel(phase.startDate)} – {dateLabel(phase.endDate)}
              </small>
            </span>
            <ChevronRight size={16} />
          </Button>
        ))}
      </section>
      <PhaseBlock key={selected.id} phase={selected}>
        <PhaseObjectives phase={selected} />
        <header className="season-line">
          <h3>Weekly targets</h3>
          <span>Range · Planned time</span>
        </header>
        {rows.map((row) => {
          const week = row.planWeek ? weeks[row.planWeek - 1] : undefined;
          const range = row.targetWeekStart
            ? weekTargets([selected], row.targetWeekStart)?.weeklyDurationSeconds
            : null;
          return (
            <div key={row.firstDay} className="phase-comparison">
              {week ? (
                <Button
                  variant="unstyled"
                  aria-current={week === current ? 'true' : undefined}
                  onClick={() => onWeek(week.week)}
                >
                  Week {week.week}
                  <small>{dateLabel(row.firstDay)}</small>
                </Button>
              ) : (
                <span>
                  Calendar week<small>{dateLabel(row.firstDay)}</small>
                </span>
              )}
              <div className="phase-range" aria-hidden="true">
                {range && (
                  <span
                    style={{
                      left: `${(100 * range.min) / scale}%`,
                      width: `${(100 * (range.max - range.min)) / scale}%`,
                    }}
                  />
                )}
                {week?.planned.seconds != null && !week.planned.missing && (
                  <i style={{ left: `${(100 * week.planned.seconds) / scale}%` }} />
                )}
              </div>
              <strong>{volumeLabel(week?.planned)}</strong>
              {row.targetWeekStart && (
                <WeekTarget
                  phase={selected}
                  weekStart={row.targetWeekStart}
                  planned={week?.planned}
                />
              )}
            </div>
          );
        })}
      </PhaseBlock>
    </div>
  );
}
