'use client';

import { useState } from 'react';
import { Button, useWorkspace } from '@athlete-panel/ui';
import { todayInTimeZone, addDays } from './dates';
import { SeasonTimeline } from './season-timeline';
import { nextPlanStart, planPhases } from './plan-phases';
import type { Plan } from '@athlete-panel/contracts';
import { planTimelineLastDay, timelineFirstDay } from './season-timeline-positions';

export function PlanTimeline({
  plan,
  end,
  selectedWeek,
  onPhase,
}: {
  plan: Plan;
  end: string | null;
  selectedWeek: string | null;
  onPhase: (id: string) => void;
}) {
  const { data, slots } = useWorkspace();
  const [expanded, setExpanded] = useState(false);
  const today = todayInTimeZone(data.profile?.timezone);
  const phases = planPhases(plan, data.plans, data.periods);
  if (!plan.startDate || !end) return null;
  const races = data.events.filter((e) => e.kind === 'race');
  const next = nextPlanStart(plan, data.plans);
  const endDay = next && end >= next ? addDays(next, -1) : end;
  const lastPhase = phases.at(-1)?.endDate;
  const following = lastPhase && addDays(lastPhase, 1);
  const last =
    following &&
    following > endDay &&
    (!next || following < next) &&
    races.some((r) => r.date === following)
      ? following
      : endDay;
  if (!phases.length && !races.some((r) => r.date >= plan.startDate! && r.date <= last))
    return null;
  const first = [plan.startDate, timelineFirstDay(phases, today)].sort()[0]!;
  const until = [last, planTimelineLastDay(phases, today, races)].sort()[1]!;
  const canOpenRace = slots.some((s) => s.id === 'race-course-link');
  return (
    <section className="plan-timeline" aria-labelledby="plan-timeline-title">
      <header>
        <h2 id="plan-timeline-title">Timeline</h2>
        <p>{plan.title}</p>
        {(first !== plan.startDate || until !== last) && (
          <Button variant="link" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Plan dates' : 'Wider season'}
          </Button>
        )}
      </header>
      <SeasonTimeline
        races={races}
        phases={phases}
        selectedWeek={selectedWeek ?? undefined}
        onPhase={onPhase}
        onRace={
          canOpenRace
            ? (id) => window.location.assign('/races?race=' + id + '&tab=overview')
            : undefined
        }
        today={today}
        firstDay={expanded ? first : plan.startDate}
        lastDay={expanded ? until : last}
      />
    </section>
  );
}
