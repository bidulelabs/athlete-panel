'use client';
import { useId, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button, Field, Input, NativeSelect } from '@athlete-panel/ui';
import type { PlannedLoad } from '@athlete-panel/contracts';
import { ProposedEdits } from './proposal-changes';
import { matchesChange, typeCounts, typeLabels } from './proposal-presentation';
import type { ProposalNames } from './proposal-weeks';
import type { ProposalReviewItems } from './proposal-approval';

const EXPANDED_CHANGE_LIMIT = 20;

export function useProposalFilter(changes: ProposalReviewItems) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [action, setAction] = useState('');
  const filtered = Boolean(query.trim() || type || action);
  const visible = useMemo(
    () =>
      filtered ? changes.filter((change) => matchesChange(change, query, type, action)) : changes,
    [changes, filtered, query, type, action],
  );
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
    hidden: changes.length - visible.length,
    heading,
    clear: () => {
      setQuery('');
      setType('');
      setAction('');
      heading.current?.focus();
    },
  };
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
  const { changes, visible, filtered, query, setQuery, type, setType, action, setAction } = filter;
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
        <Field label="Action">
          <NativeSelect value={action} onChange={(event) => setAction(event.target.value)}>
            <option value="">All actions</option>
            <option value="create">Create</option>
            <option value="update">Update</option>
            <option value="delete">Delete</option>
          </NativeSelect>
        </Field>
      </div>
      {filtered && (
        <div className="proposal-filter-result">
          <p role="status">
            Showing {visible.length} of {changes.length}{' '}
            {changes.length === 1 ? 'change' : 'changes'}.
          </p>
          <Button variant="ghost" onClick={filter.clear}>
            Clear filters
          </Button>
        </div>
      )}
      {visible.length ? (
        <ProposedEdits
          key={JSON.stringify([query.trim(), type, action])}
          changes={visible}
          namesById={namesById}
          plannedLoad={plannedLoad}
          filtered={filtered}
          collapsed={!filtered && changes.length > EXPANDED_CHANGE_LIMIT}
        />
      ) : (
        <p className="proposal-no-results">
          No changes match these filters. Try another title, type or action.
        </p>
      )}
    </>
  );
}
