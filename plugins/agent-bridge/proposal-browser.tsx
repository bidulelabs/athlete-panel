'use client';
import { useId, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button, Field, Input, NativeSelect, dateLabel } from '@athlete-panel/ui';
import {
  sportSelectionLabel,
  type PlannedLoad,
  type WorkoutMatchPreview,
} from '@athlete-panel/contracts';
import { ProposedEdits, ProposalEdit } from './proposal-changes';
import {
  matchesChange,
  proposalDateOptions,
  typeCounts,
  typeLabels,
} from './proposal-presentation';
import { calendarDate, type ProposalNames } from './proposal-weeks';
import type { ProposalReviewItems } from './proposal-approval';

const EXPANDED_CHANGE_LIMIT = 20;

type MatchRows = WorkoutMatchPreview['rows'];
function matchesRecording(row: MatchRows[number], query: string) {
  const values = [
    row.title,
    'Garmin activity link',
    sportSelectionLabel(row.finalSport),
    ...[row.date, row.plannedDate].flatMap((d) => [d, dateLabel(d, proposalDateOptions)]),
    ...row.candidates.map((c) => c.title),
  ];
  return values.join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

export function useProposalFilter(changes: ProposalReviewItems, recordings?: MatchRows) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [action, setAction] = useState('');
  const filtered = Boolean(query.trim() || type || action);
  const mixed = !!recordings || changes.some((c) => c.reviewAction.kind === 'activityLink');
  const visible = useMemo(
    () =>
      filtered
        ? changes.filter(
            (change) =>
              (!mixed || !action || change.reviewAction.kind === action) &&
              matchesChange(change, query, type, mixed ? '' : action),
          )
        : changes,
    [changes, filtered, query, type, action, mixed],
  );
  const matches = recordings ?? [];
  const visibleMatches = filtered
    ? matches.filter(
        (row) => (!action || action === 'activityLink') && matchesRecording(row, query),
      )
    : matches;
  const total = changes.length + matches.filter((r) => r.selected).length;
  const shown = visible.length + visibleMatches.filter((r) => r.selected).length;
  return {
    changes,
    visible,
    filtered,
    query,
    setQuery,
    type,
    setType,
    action,
    setAction,
    mixed,
    visibleMatches,
    shown,
    total,
    hiddenMatches: matches.length - visibleMatches.length,
    hidden: total - shown,
    heading,
    clear: () => {
      setQuery('');
      setType('');
      setAction('');
      heading.current?.focus();
    },
  };
}

function FilterControls({ filter }: { filter: ReturnType<typeof useProposalFilter> }) {
  const { changes, query, setQuery, type, setType, action, setAction } = filter;
  const [expanded, setExpanded] = useState(false);
  const filterId = useId();
  return (
    <>
      <div className="proposal-edits-heading">
        <h3 ref={filter.heading} tabIndex={-1}>
          Proposed edits
        </h3>
        <Button
          variant="ghost"
          aria-expanded={expanded}
          aria-controls={filterId}
          onClick={() => setExpanded((value) => !value)}
        >
          <Search size={16} aria-hidden="true" />
          Find changes
        </Button>
      </div>
      <div id={filterId} className="proposal-filter-fields" hidden={!expanded}>
        <Field label="Search changes">
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Title, sport or date"
          />
        </Field>
        {!filter.mixed && (
          <Field label="Item type">
            <NativeSelect value={type} onChange={(event) => setType(event.target.value)}>
              <option value="">All types</option>
              {typeCounts(changes).map((item) => (
                <option key={item.type} value={item.type}>
                  {typeLabels[item.type] ?? item.type} ({item.count})
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <Field label="Action">
          <NativeSelect value={action} onChange={(event) => setAction(event.target.value)}>
            <option value="">All actions</option>
            {filter.mixed ? (
              <>
                {changes.some((c) => c.reviewAction.kind === 'sportCorrection') && (
                  <option value="sportCorrection">Sport correction</option>
                )}
                <option value="activityLink">Garmin link</option>
                {changes.some((c) => c.reviewAction.kind === 'change') && (
                  <option value="change">Workout edit</option>
                )}
              </>
            ) : (
              <>
                <option value="create">Create</option>
                <option value="update">Update</option>
                <option value="delete">Delete</option>
              </>
            )}
          </NativeSelect>
        </Field>
      </div>
    </>
  );
}

export function ProposalBrowser({
  filter,
  namesById,
  plannedLoad,
}: {
  filter: ReturnType<typeof useProposalFilter>;
  namesById: ProposalNames;
  plannedLoad: PlannedLoad | null;
}) {
  const { changes, visible, filtered, query, type, action } = filter;
  return (
    <>
      <FilterControls filter={filter} />
      {filtered && (
        <div className="proposal-filter-result">
          <p role="status">
            Showing {filter.shown} of {filter.total} {filter.total === 1 ? 'change' : 'changes'}.
          </p>
          <Button variant="ghost" onClick={filter.clear}>
            Clear filters
          </Button>
        </div>
      )}
      {filter.mixed && changes.length <= EXPANDED_CHANGE_LIMIT ? (
        [...visible]
          .sort((a, b) => (calendarDate(a) ?? '').localeCompare(calendarDate(b) ?? ''))
          .map((change) => (
            <ProposalEdit key={change.reviewIndex} change={change} namesById={namesById} />
          ))
      ) : visible.length ? (
        <ProposedEdits
          key={JSON.stringify([query.trim(), type, action])}
          changes={visible}
          namesById={namesById}
          plannedLoad={plannedLoad}
          filtered={filtered}
          collapsed={!filtered && changes.length > EXPANDED_CHANGE_LIMIT}
        />
      ) : null}
      {!visible.length && !filter.visibleMatches.length && (
        <p className="proposal-no-results">
          No changes match these filters. Try another title, type or action.
        </p>
      )}
    </>
  );
}

export function ProposalDates({ from, to }: { from?: string; to?: string }) {
  if (!from) return null;
  const format = (day: string) =>
    dateLabel(day, { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <p className="proposal-overview-dates">
      {format(from)}
      {to && to !== from && ' – ' + format(to)}
    </p>
  );
}

export function FilteredScope({
  filter,
  count,
}: {
  filter: ReturnType<typeof useProposalFilter>;
  count: number;
}) {
  if (!filter.hidden && !filter.hiddenMatches) return null;
  return (
    <div className="proposal-apply-scope proposal-filter-scope">
      <p role="status">
        {filter.hidden ? (
          <>
            <strong>{filter.hidden} hidden by filters.</strong>{' '}
            {count === 1
              ? 'Apply includes the hidden change.'
              : 'Apply includes all ' + count + ' changes.'}
          </>
        ) : (
          'Recording choices hidden by filters.'
        )}
      </p>
      <Button variant="ghost" onClick={filter.clear}>
        Show all
      </Button>
    </div>
  );
}
