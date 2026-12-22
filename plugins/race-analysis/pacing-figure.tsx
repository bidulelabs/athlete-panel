'use client';

import type { CyclingPacingPlan } from '@athlete-panel/contracts';
import { distance } from '@athlete-panel/ui';

const roundPercent = (value: number) => Number(value.toFixed(2));

/**
 * Target power along the course: one band a section, as wide as its share of the
 * distance and as tall as its target. A coasted descent is drawn flat and labelled,
 * never with a height that could be read as a watt target.
 */
export function PacingProfile({
  plan,
  units,
  onSelect,
  selectedId,
}: {
  plan: CyclingPacingPlan;
  units: string;
  onSelect: (sectionId: string) => void;
  selectedId: string | null;
}) {
  const totalMeters = plan.sections.at(-1)?.toMeters ?? 0;
  if (totalMeters <= 0) return null;
  const highest = Math.max(
    plan.model.criticalPowerWatts,
    ...plan.sections.map((section) => section.targetWatts?.high ?? 0),
  );
  const criticalTop = roundPercent((1 - plan.model.criticalPowerWatts / highest) * 100);
  return (
    <figure className="pacing-profile">
      <figcaption className="pacing-profile-caption">
        Target power along the course. Descents are coasted and carry no target. The dashed line is
        critical power, {Math.round(plan.model.criticalPowerWatts)} W.
      </figcaption>
      <div className="pacing-profile-plot">
        <div
          className="pacing-critical-line"
          style={{ top: `${criticalTop}%` }}
          aria-hidden="true"
        />
        {plan.sections.map((section) => {
          const widthPercent = roundPercent(
            ((section.toMeters - section.fromMeters) / totalMeters) * 100,
          );
          const target = section.targetWatts;
          return (
            <button
              type="button"
              key={section.id}
              className="pacing-band"
              data-kind={section.kind}
              data-selected={section.id === selectedId || undefined}
              style={{
                left: `${roundPercent((section.fromMeters / totalMeters) * 100)}%`,
                width: `${widthPercent}%`,
                height: target
                  ? `${roundPercent(((target.low + target.high) / 2 / highest) * 100)}%`
                  : undefined,
              }}
              onClick={() => onSelect(section.id)}
            >
              <span className="sr-only">
                Section {section.index + 1}, {distance(section.fromMeters, units)} to{' '}
                {distance(section.toMeters, units)},{' '}
                {target ? `${target.low} to ${target.high} watts` : 'coasted descent'}
              </span>
            </button>
          );
        })}
      </div>
    </figure>
  );
}

/** Work capacity left along the course, so an early blow-up is visible before the race. */
export function WorkCapacityTrace({ plan }: { plan: CyclingPacingPlan }) {
  const capacity = plan.model.workCapacityJoules;
  const totalMeters = plan.sections.at(-1)?.toMeters ?? 0;
  if (totalMeters <= 0 || capacity <= 0) return null;
  const path = plan.sections
    .map((section) => {
      const left = roundPercent((section.toMeters / totalMeters) * 100);
      const top = roundPercent((1 - Math.max(0, section.workCapacityLeftJoules) / capacity) * 100);
      return `L${left} ${top}`;
    })
    .join(' ');
  return (
    <figure className="pacing-reserve">
      <figcaption className="pacing-profile-caption">
        Work capacity left, from {(capacity / 1000).toFixed(1)} kJ at the start down to{' '}
        {(plan.lowestWorkCapacityJoules / 1000).toFixed(1)} kJ at its lowest.
      </figcaption>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="presentation">
        <path d={`M0 0 ${path}`} vectorEffect="non-scaling-stroke" />
      </svg>
    </figure>
  );
}
