'use client';

import { useWorkspace } from '@athlete-panel/ui';
import { todayInTimeZone } from './dates';
import { SeasonTimeline } from './season-timeline';
import { planPhases } from './plan-phases';
import type { Plan } from '@athlete-panel/contracts';
import { planTimelineLastDay, timelineFirstDay } from './season-timeline-positions';

export function PlanTimeline({ plan, onPhase }: { plan: Plan; onPhase?: (id: string) => void }) {
  const { data, slots } = useWorkspace();
  const today = todayInTimeZone(data.profile?.timezone);
  const canOpenRace = slots.some((s) => s.id === 'race-course-link');
  const phases = planPhases(plan, data.plans, data.periods);
  if (phases.length === 0) return null;
  const races = data.events.filter((event) => event.kind === 'race');
  return (
    <section className="plan-timeline" aria-labelledby="plan-timeline-title">
      <header>
        <h2 id="plan-timeline-title">Timeline</h2>
        <p>{plan.title}</p>
      </header>
      <SeasonTimeline
        races={races}
        onPhase={onPhase}
        onRace={
          onPhase && canOpenRace
            ? (id) => window.location.assign('/races?race=' + id + '&tab=overview')
            : undefined
        }
        phases={phases}
        firstDay={timelineFirstDay(phases, today)}
        lastDay={planTimelineLastDay(phases, today, races)}
        today={today}
      />
    </section>
  );
}
