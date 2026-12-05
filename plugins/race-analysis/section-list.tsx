'use client';

import type { CourseSection } from '@athlete-panel/contracts';
import { Button, Field, Input, NativeSelect, distance } from '@athlete-panel/ui';
import { distanceFieldText, metersPerDistanceUnit } from './race-plan-form';
import { elevationLabel, finishTime, sectionKindName, terrainNames } from './presentation';
import {
  canSplit,
  fixedSectionEnds,
  mergeWithNext,
  moveEnd,
  splitSection,
  type SectionDraft,
} from './section-layout';

export function SectionList({
  sections,
  draft,
  terrain,
  suggestedLimits,
  courseMeters,
  showsKind,
  sectionSeconds,
  units,
  busy,
  onSelect,
  onChange,
}: {
  sections: CourseSection[];
  draft: SectionDraft;
  terrain: number;
  suggestedLimits: number[];
  courseMeters: number;
  showsKind: boolean;
  sectionSeconds: number[] | undefined;
  units: string;
  busy: boolean;
  onSelect: (section: CourseSection) => void;
  onChange: (next: SectionDraft) => void;
}) {
  const lengthUnit = units === 'imperial' ? 'mi' : 'km';
  return (
    <>
      <div className="race-section-resets">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            onChange({
              ends: suggestedLimits.map((toMeters) => ({ id: crypto.randomUUID(), toMeters })),
              sectionTerrain: {},
            })
          }
        >
          Suggested sections
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            onChange({
              ends: fixedSectionEnds(courseMeters, () => crypto.randomUUID()),
              sectionTerrain: {},
            })
          }
        >
          5 km sections
        </Button>
      </div>
      <div className="race-section-list">
        {sections.map((section, position) => {
          const isLast = position === sections.length - 1;
          return (
            <div className="race-section-row" key={section.id}>
              <Button
                variant="ghost"
                className="race-section-select"
                onClick={() => onSelect(section)}
              >
                <span className="sr-only">Select section </span>
                <strong>{position + 1}</strong>
                <span>
                  {distance(section.fromMeters, units)}–{distance(section.toMeters, units)}
                </span>
              </Button>
              <span>
                {showsKind && `${sectionKindName(section)} · `}
                {elevationLabel(section.ascentMeters, units)} up ·{' '}
                {elevationLabel(section.descentMeters, units)} down
              </span>
              <Field label={`Section ${position + 1} end (${lengthUnit})`}>
                {isLast ? (
                  <Input value={distanceFieldText(section.toMeters, units)} readOnly />
                ) : (
                  <Input
                    key={`${section.id}-${section.toMeters}`}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    defaultValue={distanceFieldText(section.toMeters, units)}
                    readOnly={busy}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                    }}
                    onBlur={(event) => {
                      const typed = event.currentTarget.value.trim();
                      const shown = distanceFieldText(section.toMeters, units);
                      if (typed === shown) return;
                      if (typed === '' || !Number.isFinite(Number(typed))) {
                        event.currentTarget.value = shown;
                        return;
                      }
                      const moved = moveEnd(
                        draft,
                        position,
                        Number(typed) * metersPerDistanceUnit(units),
                      );
                      event.currentTarget.value = distanceFieldText(
                        moved.ends[position]!.toMeters,
                        units,
                      );
                      if (moved.ends[position]!.toMeters !== section.toMeters) onChange(moved);
                    }}
                  />
                )}
              </Field>
              <Field label={`Section ${position + 1} terrain`}>
                <NativeSelect
                  value={draft.sectionTerrain[section.id] ?? ''}
                  disabled={busy}
                  onChange={(event) => {
                    const sectionTerrain = { ...draft.sectionTerrain };
                    if (event.target.value === '') delete sectionTerrain[section.id];
                    else sectionTerrain[section.id] = Number(event.target.value);
                    onChange({ ends: draft.ends, sectionTerrain });
                  }}
                >
                  <option value="">Overall · {terrainNames[terrain - 1]}</option>
                  {terrainNames.map((name, index) => (
                    <option key={name} value={index + 1}>
                      {index + 1} · {name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <strong className="race-section-time">
                {finishTime(sectionSeconds?.[position])}
              </strong>
              <div className="race-section-actions">
                <Button
                  variant="ghost"
                  disabled={busy || !canSplit(draft.ends, position)}
                  onClick={() => onChange(splitSection(draft, position, crypto.randomUUID()))}
                >
                  Split section {position + 1}
                </Button>
                {!isLast && (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => onChange(mergeWithNext(draft, position))}
                  >
                    Merge section {position + 1} with the next
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
