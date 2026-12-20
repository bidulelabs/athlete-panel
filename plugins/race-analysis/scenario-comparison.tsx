'use client';

import { useState, useSyncExternalStore } from 'react';
import { Badge, Field, NativeSelect } from '@athlete-panel/ui';
import type { RacePlan, RaceScenario } from '@athlete-panel/contracts';
import {
  assumptionText,
  comparisonRows,
  type CellNote,
  type ComparisonCell,
} from './scenario-comparison-rows';
import type { PlanChange, ScenarioOutcome, scenarioChanges } from './scenarios';
import { weatherSourceText } from './weather-source';

export type ScenarioAction = 'Apply' | 'Edit' | 'Duplicate' | 'Delete';
export type ScenarioColumn = {
  scenario: RaceScenario;
  outcome: ScenarioOutcome;
  changes: ReturnType<typeof scenarioChanges>;
  outdatedReasons: string[];
  planChanges: PlanChange[];
};

function CellView({ cell, planCell }: { cell: ComparisonCell; planCell?: ComparisonCell }) {
  const notes: CellNote[] = [
    ...(cell.notes ?? []),
    ...(planCell
      ? [
          {
            text: `plan: ${[planCell.main, ...(planCell.notes ?? []).map((note) => note.text)].join(' · ')}`,
            late: planCell.late || planCell.notes?.some((note) => note.late),
          },
        ]
      : []),
  ];
  return (
    <>
      <span className={cell.late ? 'race-late' : undefined}>{cell.main}</span>
      {notes.map((note) => (
        <small key={note.text} className={note.late ? 'race-late' : undefined}>
          {note.text}
        </small>
      ))}
    </>
  );
}

const WhyItChanges = ({ reasons }: { reasons: string[] }) =>
  reasons.length === 0 ? (
    <>No change from the plan</>
  ) : (
    <ul className="race-assumptions">
      {reasons.map((reason) => (
        <li key={reason}>{reason}</li>
      ))}
    </ul>
  );

export const applyBlockedReason = ({ outdatedReasons, planChanges }: ScenarioColumn) =>
  outdatedReasons.length > 0
    ? 'Outdated: review it and save it again before applying.'
    : planChanges.length === 0
      ? 'Same as the plan: nothing to apply.'
      : null;

const subscribeToPhoneWidth = (notify: () => void) => {
  const query = window.matchMedia('(max-width: 760px)');
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
};
const isPhoneWidth = () => window.matchMedia('(max-width: 760px)').matches;

export function ScenarioComparison({
  preparationDirty,
  planOutcome,
  racePlan,
  raceDate,
  columns,
  atLimit,
  busy,
  onAction,
}: {
  planOutcome: ScenarioOutcome;
  preparationDirty: boolean;
  racePlan: RacePlan;
  raceDate: string;
  columns: ScenarioColumn[];
  atLimit: boolean;
  busy: boolean;
  onAction: (scenario: RaceScenario, action: ScenarioAction) => void;
}) {
  const isPhone = useSyncExternalStore(subscribeToPhoneWidth, isPhoneWidth, () => false);
  const [selectedScenarioId, setSelectedScenarioId] = useState('');
  const selectedColumn =
    columns.find((column) => column.scenario.id === selectedScenarioId) ?? columns[0]!;
  const visibleColumns = isPhone ? [selectedColumn] : columns;
  const rows = comparisonRows(planOutcome);
  const assumptionSummary = ({ scenario, outcome }: ScenarioColumn) =>
    assumptionText(scenario, outcome, 'No effort or weather change');
  const actions = (column: ScenarioColumn) => {
    const { scenario } = column;
    const blockedReason =
      applyBlockedReason(column) ??
      (preparationDirty ? 'Save your preparation draft before applying a scenario.' : null);
    const blockedId = `race-apply-blocked-${scenario.id}`;
    const describedBy = [atLimit && 'race-scenario-limit', blockedReason && blockedId]
      .filter(Boolean)
      .join(' ');
    return (
      <>
        <NativeSelect
          aria-label={`${scenario.name} actions`}
          aria-describedby={describedBy || undefined}
          value=""
          disabled={busy}
          onChange={(event) => onAction(scenario, event.target.value as ScenarioAction)}
        >
          <option value="">Actions</option>
          <option value="Apply" disabled={blockedReason !== null}>
            Apply to plan…
          </option>
          <option value="Edit">Edit</option>
          <option value="Duplicate" disabled={atLimit}>
            Duplicate
          </option>
          <option value="Delete">Delete</option>
        </NativeSelect>
        {blockedReason && <small id={blockedId}>{blockedReason}</small>}
      </>
    );
  };
  return (
    <>
      {isPhone && (
        <Field label="Scenario">
          <NativeSelect
            value={selectedColumn.scenario.id}
            onChange={(event) => setSelectedScenarioId(event.target.value)}
          >
            {columns.map((column) => (
              <option key={column.scenario.id} value={column.scenario.id}>
                {column.scenario.name} · {assumptionSummary(column)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <div className="race-scenario-scroll">
        <table className="race-scenario-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Measure</span>
              </th>
              {!isPhone && (
                <th scope="col" className="race-scenario-plan">
                  <strong>Current plan</strong>
                  <small>{assumptionText(racePlan, planOutcome, 'Estimate as is')}</small>
                </th>
              )}
              {visibleColumns.map((column) => (
                <th key={column.scenario.id} scope="col">
                  <strong>{column.scenario.name}</strong>
                  {column.outdatedReasons.length > 0 && <Badge variant="outline">Outdated</Badge>}
                  <small>{assumptionSummary(column)}</small>
                  {column.scenario.weatherSource && (
                    <small>{weatherSourceText(column.scenario.weatherSource, raceDate)}</small>
                  )}
                  {actions(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                {!isPhone && (
                  <td className="race-scenario-plan">
                    <CellView cell={row.cell(planOutcome, null)} />
                  </td>
                )}
                {visibleColumns.map((column) => (
                  <td key={column.scenario.id}>
                    <CellView
                      cell={row.cell(column.outcome, column.changes)}
                      planCell={isPhone ? row.cell(planOutcome, null) : undefined}
                    />
                  </td>
                ))}
              </tr>
            ))}
            {!isPhone && (
              <tr>
                <th scope="row">Why it changes</th>
                <td className="race-scenario-plan">The reference</td>
                {columns.map((column) => (
                  <td key={column.scenario.id}>
                    <WhyItChanges reasons={column.changes.reasons} />
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {isPhone && (
        <details className="race-disclosure">
          <summary>Why it changes</summary>
          <div className="race-disclosure-body">
            <WhyItChanges reasons={selectedColumn.changes.reasons} />
          </div>
        </details>
      )}
    </>
  );
}
