'use client';
import { equipmentWarnings } from '../training/public/shared';
import { useState } from 'react';
import { ChevronRight, Flag, Target, NotebookPen, Layers, Circle } from 'lucide-react';
import {
  Badge,
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
  dateLabel,
  distance,
  duration,
  sportLabel,
  useWorkspace,
  SportIcon,
} from '@athlete-panel/ui';
import type { Entity, PlannedLoad, ProposalDetails, Workout } from '@athlete-panel/contracts';
import { proposalRows, type ReviewRow } from './proposal-diff';
import {
  changeType,
  changeTitle,
  changeAction,
  describeTypes,
  editedWeekFacts,
  typeLabels,
  proposalDateOptions,
  undatedGroupTitle,
} from './proposal-presentation';
import {
  calendarDate,
  isPerformedDateChange,
  type ProposalNames,
  type ReviewEntityChange,
  recordDates,
  groupChangesByWeek,
  groupChangesByMonth,
} from './proposal-weeks';
import type { ProposalReviewItems } from './proposal-approval';
import { SportCorrectionRow, CorrectionTotals } from './proposal-sport-correction';
import { ProposalWeekLoad } from './proposal-week-load-view';

type ReviewedLoad = PlannedLoad | null;

const MONTH_GROUP_CHANGE_LIMIT = 200;

export function ProposalType({ type, record }: { type: string; record?: Entity | null }) {
  const Icon =
    type === 'race'
      ? Flag
      : type === 'goal'
        ? Target
        : type === 'note'
          ? NotebookPen
          : type === 'plan'
            ? Layers
            : Circle;
  return (
    <span className={`proposal-type proposal-type-${type}`}>
      <span aria-hidden="true">
        {type === 'workout' ? (
          <SportIcon sport={record && 'sport' in record ? record.sport : undefined} size={15} />
        ) : (
          <Icon size={15} />
        )}
      </span>
      {typeLabels[type] ?? type}
    </span>
  );
}

function GroupSummary({ changes, movedOut }: { changes: ProposalReviewItems; movedOut: number }) {
  if (changes.length === 0)
    return (
      <span className="proposal-group-counts">
        {movedOut} workout{movedOut === 1 ? '' : 's'} moved out
      </span>
    );
  const deleted = changes.filter((change) => changeAction(change) === 'delete').length;
  return (
    <span className="proposal-group-counts">
      {describeTypes(changes)}
      {deleted > 0 && (
        <span className="proposal-deletions">
          {' '}
          · {deleted} deletion{deleted === 1 ? '' : 's'}
        </span>
      )}
    </span>
  );
}

export function ProposedEdits({
  changes,
  namesById,
  plannedLoad,
  collapsed,
  filtered,
}: {
  changes: ProposalReviewItems;
  namesById: ProposalNames;
  plannedLoad: ReviewedLoad;
  collapsed: boolean;
  filtered: boolean;
}) {
  const changeIds = new Set(changes.map((change) => change.id));
  const datesLeft =
    plannedLoad?.movedOutWorkouts
      .filter(({ workoutId }) => changeIds.has(workoutId))
      .map(({ date }) => date) ?? [];
  const months = groupChangesByMonth(changes, datesLeft);
  const exceedsInlineLimit = changes.length > MONTH_GROUP_CHANGE_LIMIT;
  const collapseWeeks = collapsed || exceedsInlineLimit;
  if (months.filter((month) => month.month).length <= 2 && !exceedsInlineLimit)
    return (
      <ProposedEditsByWeek
        changes={changes}
        datesLeft={datesLeft}
        namesById={namesById}
        plannedLoad={plannedLoad}
        collapsed={collapsed}
      />
    );
  return months.map((month) =>
    month.month ? (
      <ProposalMonth
        key={month.month}
        month={month}
        namesById={namesById}
        plannedLoad={plannedLoad}
        collapsed={!filtered || exceedsInlineLimit}
      />
    ) : (
      <ProposedEditsByWeek
        key="undated"
        changes={month.changes}
        datesLeft={month.datesLeft}
        namesById={namesById}
        plannedLoad={plannedLoad}
        collapsed={collapseWeeks}
      />
    ),
  );
}

function ProposalMonth({
  month,
  namesById,
  plannedLoad,
  collapsed,
}: {
  month: { month: string | null; changes: ProposalReviewItems; datesLeft: string[] };
  namesById: ProposalNames;
  plannedLoad: ReviewedLoad;
  collapsed: boolean;
}) {
  const [expanded, setExpanded] = useState(!collapsed);
  return (
    <details
      className="proposal-month"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>
        <strong>{dateLabel(`${month.month}-01`, { month: 'long', year: 'numeric' })}</strong>
        <GroupSummary changes={month.changes} movedOut={month.datesLeft.length} />
        <ChevronRight size={16} aria-hidden="true" />
      </summary>
      {expanded && (
        <ProposedEditsByWeek
          changes={month.changes}
          datesLeft={month.datesLeft}
          namesById={namesById}
          plannedLoad={plannedLoad}
          collapsed={collapsed}
        />
      )}
    </details>
  );
}

function ProposedEditsByWeek({
  changes,
  datesLeft,
  namesById,
  plannedLoad,
  collapsed,
}: {
  collapsed: boolean;
  changes: ProposalReviewItems;
  datesLeft: string[];
  namesById: ProposalNames;
  plannedLoad: ReviewedLoad;
}) {
  const { weekStartsOn } = useWorkspace();
  return groupChangesByWeek(changes, plannedLoad?.weekStartsOn ?? weekStartsOn, datesLeft).map(
    (week) => (
      <ProposalWeek
        key={week.weekStart ?? 'undated'}
        week={week}
        namesById={namesById}
        plannedLoad={plannedLoad}
        collapsed={collapsed}
      />
    ),
  );
}

function ProposalWeek({
  week,
  namesById,
  plannedLoad,
  collapsed,
}: {
  week: { weekStart: string | null; changes: ProposalReviewItems; datesLeft: string[] };
  namesById: ProposalNames;
  plannedLoad: ReviewedLoad;
  collapsed: boolean;
}) {
  const { data } = useWorkspace();
  const [expanded, setExpanded] = useState(!collapsed);
  const weekLoad = plannedLoad?.weeks.find(({ weekStart }) => weekStart === week.weekStart);
  const title = week.weekStart
    ? `Week of ${dateLabel(week.weekStart, { day: 'numeric', month: 'short', year: 'numeric' })}`
    : undatedGroupTitle(week.changes);
  return (
    <section className="proposal-week" aria-label={title}>
      <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary className="proposal-week-heading">
          <h4>{title}</h4>
          <GroupSummary changes={week.changes} movedOut={week.datesLeft.length} />
          <ChevronRight className="proposal-week-chevron" size={16} aria-hidden="true" />
        </summary>
        {expanded && weekLoad && (
          <ProposalWeekLoad load={weekLoad} units={data.profile?.units ?? 'metric'} />
        )}
        {expanded &&
          week.changes.map((change) => (
            <ProposalEdit key={change.reviewIndex} change={change} namesById={namesById} />
          ))}
        {expanded && <CorrectionTotals changes={week.changes} />}
      </details>
    </section>
  );
}

export function ProposalEdit({
  change,
  namesById,
}: {
  change: ProposalReviewItems[number];
  namesById: ProposalNames;
}) {
  const { reviewAction } = change;
  if (change.entity === 'workout' && change.before && change.after) {
    if (reviewAction.kind === 'sportCorrection')
      return (
        <SportCorrectionRow
          before={change.before}
          after={change.after}
          date={calendarDate(change)}
          action={reviewAction}
        />
      );
    if (reviewAction.kind === 'activityLink' && change.after.completion)
      return (
        <SavedRecording
          before={change.before.completion}
          after={change.after.completion}
          title={change.after.title}
        />
      );
  }
  return <ReviewChange change={change} namesById={namesById} caption="Proposed field changes" />;
}

// The saved workout can contain both a correction and a link. Show the link's
// own measurements here without repeating the sport edit or reading live data.
function SavedRecording({
  before,
  after,
  title,
}: {
  before: Workout['completion'];
  after: NonNullable<Workout['completion']>;
  title: string;
}) {
  const { data } = useWorkspace();
  const values = (log: typeof after) =>
    [
      log.durationSeconds == null ? 'Duration unknown' : duration(log.durationSeconds),
      log.distanceMeters == null
        ? 'Distance unknown'
        : distance(log.distanceMeters, data.profile?.units ?? 'metric'),
    ].join(' · ');
  return (
    <section className="proposal-diff saved-recording" aria-label="Garmin link">
      <strong>
        {title} · {dateLabel(after.performedDate, proposalDateOptions)}
      </strong>
      <p>
        {before ? 'Manual log · ' + values(before) : 'Planned'} →{' '}
        <strong>Garmin · {values(after)}</strong>
      </p>
      <p>Garmin measurements are read-only.</p>
    </section>
  );
}

const pluralCountLabel = (count: number, noun: string) =>
  count > 0 && `${count} ${noun}${count === 1 ? '' : 's'}`;

const itemFields = (row: ReviewRow) =>
  row.fields && (
    <details className="review-item-fields">
      <summary>Show fields</summary>
      <dl>
        {row.fields.map((item) => (
          <div key={item.field}>
            <dt>{item.field}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );

export function ReviewChange({
  change,
  namesById,
  caption,
  context = false,
}: {
  change: ReviewEntityChange<ProposalDetails['changes'][number]> & { previewFields?: boolean };
  namesById: ProposalNames;
  caption: string;
  context?: boolean;
}) {
  const { data } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const [expanded, setExpanded] = useState(false);
  const record = change.after ?? change.before;
  const planned = change.entity === 'workout' && !context ? change.after : null;
  const warnings =
    planned?.exercises?.flatMap((e) =>
      equipmentWarnings(
        e.equipment,
        namesById.equipment ?? data.profile?.equipmentPreferences,
        planned.trainingLocationId,
        units === 'imperial',
      ).map((w) => e.name + ' · ' + w),
    ) ?? [];
  const action = changeAction(change);
  const type = changeType(change);
  const date = calendarDate(change);
  const dates = recordDates(change);
  const dateChanged = change.before && change.after && dates.before !== dates.after;
  const performedDateChanged = isPerformedDateChange(change);
  const summaryFacts = [
    change.readyForZwift && 'Ready for Zwift',
    date && `${performedDateChanged ? 'Performed ' : ''}${dateLabel(date, proposalDateOptions)}`,
    dateChanged &&
      !performedDateChanged &&
      `moved from ${dates.before ? dateLabel(dates.before) : 'unscheduled'}`,
    change.scheduledDates &&
      change.entity === 'workout' &&
      change.before &&
      change.after?.completion &&
      change.before.completion?.performedDate !== change.after.completion.performedDate &&
      `Performed ${dateLabel(change.after.completion.performedDate, proposalDateOptions)}`,
    change.entity === 'period' &&
      record &&
      'role' in record &&
      `${record.role[0]!.toUpperCase()}${record.role.slice(1)} phase until ${dateLabel(record.endDate, proposalDateOptions)}`,
    record && 'focus' in record && record.focus,
    ...(record && 'pacing' in record
      ? [
          data.events.find((event) => event.id === record.eventId)?.title,
          pluralCountLabel(record.pacing.length, 'section'),
          pluralCountLabel(record.stations.length, 'aid station'),
          pluralCountLabel(record.nutrition.schedule.length, 'scheduled product'),
        ]
      : []),
    ...(change.entity === 'period' && record && 'editedWeeks' in record
      ? editedWeekFacts(record)
      : []),
    change.entity !== 'period' &&
      record &&
      'startDate' in record &&
      record.startDate &&
      `starts ${dateLabel(record.startDate, proposalDateOptions)}`,
    record && 'kind' in record && record.kind === 'rest' && 'Rest day',
    record && 'sport' in record && record.sport && sportLabel(record.sport),
    record &&
      'durationSeconds' in record &&
      record.durationSeconds != null &&
      duration(record.durationSeconds),
    record &&
      'distanceMeters' in record &&
      record.distanceMeters != null &&
      distance(record.distanceMeters, units),
  ].filter(Boolean);
  const rows =
    expanded || change.previewFields
      ? proposalRows(change, units, namesById, data.profile ? undefined : 'Unknown product')
      : [];
  // Keep long descriptions in the full table, never truncate a comparison.
  const preview =
    !expanded &&
    change.previewFields &&
    rows[0] &&
    rows[0].before.length + rows[0].after.length <= 100 &&
    rows[0];
  const single = !context && action !== 'update';
  const beforeLabel = context ? 'When the agent read it' : 'Before';
  const afterLabel = context ? 'Now' : 'After';
  const singleLabel = action === 'create' ? 'New value' : 'Will be removed';
  return (
    <details
      className="proposal-diff"
      data-type={type}
      data-action={action}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="proposal-diff-summary">
        <span className="proposal-row-copy">
          <span className="proposal-row-heading">
            <ProposalType type={type} record={record} />{' '}
            <span className="proposal-diff-title">{changeTitle(change)}</span>
          </span>
          <span className="proposal-diff-facts">{summaryFacts.join(' · ')}</span>
          {preview && (
            <span className="proposal-field-preview">
              <span>{preview.field}</span> <span className="sr-only">Before </span>
              {preview.before}
              <span aria-hidden="true"> → </span>
              <span className="sr-only"> After </span>
              <strong>{preview.after}</strong>
              {rows.length > 1 && (
                <span>
                  {' '}
                  · {rows.length - 1} more {rows.length === 2 ? 'field' : 'fields'}
                </span>
              )}
            </span>
          )}
          {warnings.length > 0 && (
            <span className="proposal-diff-facts">
              <strong>Equipment availability</strong> · {warnings.join(' · ')}
            </span>
          )}
        </span>
        <Badge className={`badge proposal-action proposal-action-${action}`}>
          {context
            ? { create: 'Created', update: 'Updated', delete: 'Deleted' }[action]
            : { create: 'Create', update: 'Update', delete: 'Delete' }[action]}
        </Badge>
        <ChevronRight className="proposal-row-chevron" size={16} aria-hidden="true" />
      </summary>
      {expanded && (
        <>
          <Table className={`review-fields ${single ? 'review-single' : ''}`}>
            <caption className="sr-only">{caption}</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Field</TableHead>
                {!single && <TableHead>{beforeLabel}</TableHead>}
                <TableHead>{single ? singleLabel : afterLabel}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.field}>
                  <TableHead scope="row">{row.field}</TableHead>
                  {!single && (
                    <TableCell>
                      <span className="review-mobile-label">{beforeLabel}: </span>
                      {row.before}
                      {row.fieldsSide === 'before' && itemFields(row)}
                    </TableCell>
                  )}
                  <TableCell>
                    {!single && <span className="review-mobile-label">{afterLabel}: </span>}
                    {single && action === 'delete' ? row.before : row.after}
                    {(single || row.fieldsSide === 'after') && itemFields(row)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <details className="review-technical">
            <summary>Technical details (complete record)</summary>
            <div className="diff-columns">
              <div>
                <small>BEFORE</small>
                <pre>{JSON.stringify(change.before, null, 2)}</pre>
              </div>
              <div>
                <small>AFTER</small>
                <pre>{JSON.stringify(change.after, null, 2)}</pre>
              </div>
            </div>
          </details>
        </>
      )}
    </details>
  );
}
