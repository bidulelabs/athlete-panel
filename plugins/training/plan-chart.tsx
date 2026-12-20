import type { Period, Plan } from '@athlete-panel/contracts';
import { Button, dateLabel, duration, startOfWeek, useWorkspace } from '@athlete-panel/ui';
import { ChevronRight } from 'lucide-react';
import { type PlanWeek } from './plan-volume';
import { phaseWeekRows } from './plan-phases';
import { weekTargets } from './phase-targets';
import { WeekTarget } from './phase-weeks';
import { PhaseBlock } from './phases';
import { PlanTimeline } from './plan-timeline';

export function volumeLabel(total: { seconds: number | null; missing: number } | undefined) {
  if (total?.seconds == null) return total?.missing ? 'Unknown' : '—';
  return duration(total.seconds) + (total.missing ? ' known' : '');
}
type WeekChoice = { weeks: PlanWeek[]; current: PlanWeek; onWeek: (n: number) => void };

export function VolumeChart({ weeks, current, onWeek }: WeekChoice) {
  const { isMobile } = useWorkspace();
  const limit = isMobile ? 7 : 12;
  const offset = Math.max(
    0,
    Math.min(weeks.length - limit, current.week - 1 - Math.floor(limit / 2)),
  );
  const visible = weeks.slice(offset, offset + limit);
  const ceiling = Math.max(
    1,
    ...visible.flatMap((w) => [w.planned.seconds ?? 0, w.recorded?.seconds ?? 0]),
  );
  const step = Math.max(
    900,
    Math.ceil(ceiling / 4 / (ceiling > 7200 ? 3600 : 900)) * (ceiling > 7200 ? 3600 : 900),
  );
  const height = (seconds: number) => (100 * seconds) / (step * 4);
  return (
    <section className="volume-figure" aria-label="Weekly volume">
      <header className="season-line">
        <h2>Weekly volume</h2>
        <span className="volume-key">
          <span>Planned</span>
          <span>Recorded</span>
        </span>
      </header>
      <div className="volume-chart">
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
  if (!plan.startDate)
    return <p>Set a start date in Plan details to schedule phases and weekly targets.</p>;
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
      <PlanTimeline plan={plan} onPhase={onPhase} />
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
                  {week?.planned.seconds != null && (
                    <i style={{ left: `${(100 * week.planned.seconds) / scale}%` }} />
                  )}
                </div>
                <strong>{volumeLabel(week?.planned)}</strong>
                {row.targetWeekStart && (
                  <WeekTarget phase={selected} weekStart={row.targetWeekStart} />
                )}
              </div>
            );
          })}
        </PhaseBlock>
      </div>
    </>
  );
}
