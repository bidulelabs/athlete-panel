import { compareImportRows } from './import-comparison';
import type { ProposalSummary, ProposalDetails, EntityChange } from '@athlete-panel/contracts';
import { dateLabel, dateTimeLabel } from '@athlete-panel/ui';
import { changeTitle, changeAction } from './proposal-presentation';

export function inboxTitle(p: Pick<ProposalSummary, 'title' | 'summary'>) {
  const text = p.title || p.summary.trim().replace(/\s+/g, ' ') || 'Training adjustment';
  return text.length <= 100 ? text : text.slice(0, 97).replace(/\s+\S*$/, '') + '…';
}
export function inboxDates({ dateBounds: { from, to } }: ProposalSummary) {
  const label = (date: string) =>
    dateLabel(date, { day: 'numeric', month: 'short', year: 'numeric' });
  return from ? label(from) + (to && to !== from ? ' – ' + label(to) : '') : 'No scheduled date';
}
export function inboxName(p: ProposalSummary) {
  return [inboxDates(p), inboxTitle(p), dateTimeLabel(p.createdAt), p.id.slice(0, 8)].join(' · ');
}

// Keep independent branches visible. In a diamond, show a shared ancestor once,
// under the newest visible descendant. Filtering can promote any match.
export function groupRevisions(items: ProposalSummary[]) {
  const childOf = new Set(items.flatMap((p) => p.predecessors ?? []));
  const roots = items.filter((p) => !childOf.has(p.id));
  const parentGroups = new Map<string, ProposalSummary[]>();
  const groups = roots.map((item) => {
    const earlier: ProposalSummary[] = [];
    for (const ancestor of item.predecessors ?? [])
      if (!parentGroups.has(ancestor)) parentGroups.set(ancestor, earlier);
    return { item, earlier };
  });
  for (const p of items) parentGroups.get(p.id)?.push(p);
  return groups;
}

const stable = (record: unknown) =>
  JSON.stringify(record, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
const key = (c: EntityChange) => c.entity + ':' + c.id;
const describe = (c: EntityChange) =>
  [c.afterEffectiveDate ?? c.beforeEffectiveDate, changeTitle(c), changeAction(c)]
    .filter(Boolean)
    .join(' · ');
export function compareRevisions(previous: ProposalDetails, current: ProposalDetails) {
  const older = new Map(previous.changes.map((c) => [key(c), c]));
  const result: {
    label: string;
    fields: string[];
    before?: EntityChange;
    after?: EntityChange;
    values?: { field: string; before: string; after: string }[];
  }[] = compareImportRows(previous.raceImport, current.raceImport);
  const mixed = !!previous.raceImport !== !!current.raceImport;
  for (const change of current.changes) {
    const prior = older.get(key(change));
    if (!prior) {
      result.push({
        label: (mixed ? 'Individual edit · ' : 'New in revision · ') + describe(change),
        fields: [],
        after: change,
      });
      continue;
    }
    older.delete(key(change));
    if (stable(prior) === stable(change)) continue;
    const keys = new Set([...Object.keys(prior.after ?? {}), ...Object.keys(change.after ?? {})]);
    const fields = [...keys].filter(
      (k) =>
        stable(Reflect.get(prior.after ?? {}, k)) !== stable(Reflect.get(change.after ?? {}, k)),
    );
    result.push({ label: 'Changed · ' + describe(change), fields, before: prior, after: change });
  }
  for (const prior of older.values())
    result.push({
      label: (mixed ? 'Individual edit · ' : 'Omitted from revision · ') + describe(prior),
      fields: [],
      before: prior,
    });
  return result;
}
