import type { Period, Plan } from '@athlete-panel/contracts';
import { Button, dateLabel, duration, startOfWeek, useWorkspace } from '@athlete-panel/ui';
import { useRef } from 'react';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import { type PlanWeek } from './plan-volume';
import { phaseWeekRows } from './plan-phases';
import { weekTargets } from './phase-targets';
import { WeekTarget } from './phase-weeks';
import { PhaseBlock } from './phases';
import { PlanTimeline } from './plan-timeline';

export function volumeLabel(total: { seconds: number | null; missing: number } | undefined) {
  if (!total) return '—';
  const time = total.seconds === null ? (total.missing ? 'Unknown' : '—') : duration(total.seconds);
  return total.missing ? `${time} · ${total.missing} missing` : time;
}
type WeekChoice = { weeks: PlanWeek[]; current: PlanWeek; onWeek: (n: number) => void };

export function VolumeChart({ weeks, current, onWeek }: WeekChoice) {
  const { isMobile } = useWorkspace();
  const limit = isMobile ? 7 : 12;
  const offset = Math.floor((current.week - 1) / limit) * limit;
  const chart = useRef<HTMLDivElement>(null);
  function navigate(n: number) {
    const week = Math.max(1, Math.min(n, weeks.length));
    onWeek(week);
    requestAnimationFrame(() =>
      chart.current
        ?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
        ?.focus({ preventScroll: true }),
    );
  }
  const visible = weeks.slice(offset, offset + limit);
  const ceiling = Math.max(
    1,
    ...weeks.flatMap((w) => [w.planned.seconds ?? 0, w.recorded?.seconds ?? 0]),
  );
  const step = Math.max(
    900,
    Math.ceil(ceiling / 4 / (ceiling > 7200 ? 3600 : 900)) * (ceiling > 7200 ? 3600 : 900),
  );
  const height = (seconds: number) => (100 * seconds) / (step * 4);
  if (weeks.length === 1 && current.planned.seconds === null && current.recorded?.seconds == null)
    return (
      <p className="volume-empty">
        {current.planned.missing
          ? `${current.planned.missing} ${current.planned.missing === 1 ? 'workout has' : 'workouts have'} no duration. `
          : ''}
        Add a duration to see weekly volume.
      </p>
    );
  return (
    <section className="volume-figure" aria-label="Weekly volume">
      <header className="season-line">
        <h2>Weekly volume</h2>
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
        <span className="volume-key">
          <span>Planned</span>
          <span>Recorded</span>
        </span>
      </header>
      <p className="volume-reading" aria-live="polite">
        <strong>
          Week {current.week}
          {current.date
            ? ` · ${dateLabel(current.date)} – ${dateLabel(current.days.at(-1)!.date!)}`
            : ''}
        </strong>
        <span>
          Planned {volumeLabel(current.planned)} · Recorded {volumeLabel(current.recorded)}
        </span>
      </p>
      {visible.every((w) => w.planned.seconds == null && w.recorded?.seconds == null) ? (
        <p className="volume-note">
          No timed sessions in these weeks. Add a duration to compare planned and recorded time.
        </p>
      ) : null}
      <div ref={chart} className="volume-chart">
        {[4, 3, 2, 1, 0].map((tick) => (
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
                  navigate(nextWeek);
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
              <span className="volume-number">{w.week}</span>
            </Button>
          );
        })}
        <div className="volume-phases" aria-hidden="true">
          {visible.map((w, i) => {
            if (i > 0 && visible[i - 1]?.phase === w.phase) return null;
            const last = visible.findIndex((other, j) => j > i && other.phase !== w.phase);
            return (
              <span
                key={w.week}
                data-role={w.phase?.role}
                style={{ flex: (last === -1 ? visible.length : last) - i }}
              >
                {w.phase?.name}
              </span>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function PhasePlanner({
  plan,
  phases,
  selected,
  onPhase,
  onSchedule,
  weeks,
  current,
  onWeek,
}: WeekChoice & {
  plan: Plan;
  phases: Period[];
  selected: Period | undefined;
  onPhase: (id: string) => void;
  onSchedule: () => void;
}) {
  const { data, weekStartsOn } = useWorkspace();
  if (!plan.startDate)
    return (
      <div className="plan-intro">
        <p>Schedule this plan to set phases and weekly targets.</p>
        <Button variant="outline" onClick={onSchedule}>
          Set start date
        </Button>
      </div>
    );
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
    <>
      <PlanTimeline
        plan={plan}
        end={weeks.at(-1)!.days.at(-1)!.date}
        selectedWeek={current.date}
        onPhase={onPhase}
      />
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
    </>
  );
}
