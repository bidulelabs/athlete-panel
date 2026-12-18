'use client';

import { useWorkspace } from '@athlete-panel/ui';
import { todayInTimeZone } from './dates';
import { SeasonTimeline } from './season-timeline';
import {
  activePlan,
  activePlanPhases,
  planTimelineLastDay,
  timelineFirstDay,
} from './season-timeline-positions';

export function PlanTimeline() {
  const { data } = useWorkspace();
  const today = todayInTimeZone(data.profile?.timezone);
  const phases = activePlanPhases(data.plans, data.periods, today);
  if (phases.length === 0) return null;
  const races = data.events.filter((event) => event.kind === 'race');
  return (
    <section className="plan-timeline" aria-labelledby="plan-timeline-title">
      <header>
        <h2 id="plan-timeline-title">Timeline</h2>
        <p>{activePlan(data.plans, today)!.title}</p>
      </header>
      <SeasonTimeline
        races={races}
        phases={phases}
        firstDay={timelineFirstDay(phases, today)}
        lastDay={planTimelineLastDay(phases, today, races)}
        today={today}
      />
    </section>
  );
}
