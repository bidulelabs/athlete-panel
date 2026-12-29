'use client';
import { equipmentWarnings } from '../training/public/shared';
import { useState } from 'react';
import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CalendarDays,
  Flag,
  Target,
  NotebookPen,
  Layers,
  Circle,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
  dateLabel,
  distance,
  duration,
  markdownToPlainText,
  sportLabel,
  useWorkspace,
  SportIcon,
} from '@athlete-panel/ui';
import type { PlannedLoad, ProposalDetails, Workout } from '@athlete-panel/contracts';
import { proposalRows, type ReviewRow } from './proposal-diff';
import { changedMeasures, workoutIcon, workoutScan, workoutSport } from './proposal-workout';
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
import { previewFields, type ProposalReviewItems } from './proposal-approval';
import { SportCorrectionRow, CorrectionTotals } from './proposal-sport-correction';
import {
  ProposalWeekLoad,
  ProposalDayChart,
  WeekDuration,
  weekTimeChange,
  chartPeakSeconds,
  type WeekLoad,
} from './proposal-week-load-view';

type ReviewedLoad = {
  weekStartsOn: PlannedLoad['weekStartsOn'];
  byStart: Map<string, WeekLoad>;
  peak: number;
} | null;

const MONTH_GROUP_CHANGE_LIMIT = 200;

function ProposalType({
  type,
  workout,
  compact,
}: {
  type: string;
  workout: Workout | null;
  compact?: boolean;
}) {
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
          <SportIcon sport={workoutIcon(workout)} size={compact ? 20 : 15} />
        ) : (
          <Icon size={compact ? 19 : 15} />
        )}
      </span>
      {compact ? (
        <span className="sr-only">{typeLabels[type] ?? type}</span>
      ) : (
        (typeLabels[type] ?? type)
      )}
    </span>
  );
}

function GroupSummary({
  changes,
  movedOut,
  timeChange,
}: {
  changes: ProposalReviewItems;
  movedOut: number;
  timeChange?: string | null;
}) {
  const deleted = changes.filter((change) => changeAction(change) === 'delete').length;
  return (
    <span className="proposal-group-counts">
      {changes.length
        ? describeTypes(changes)
        : `${movedOut} workout${movedOut === 1 ? '' : 's'} moved out`}
      {deleted > 0 && (
        <span className="proposal-deletions">
          {' '}
          · {deleted} deletion{deleted === 1 ? '' : 's'}
        </span>
      )}
      {timeChange && <span className="proposal-week-delta"> · {timeChange}</span>}
    </span>
  );
}

export function isQuickScanChange(change: ProposalReviewItems[number]) {
  return (
    change.reviewAction.kind === 'change' &&
    !!calendarDate(change) &&
    ['workout', 'note', 'event', 'period'].includes(change.entity)
  );
}

export function useQuickScanRows(visible: ProposalReviewItems, namesById: ProposalNames) {
  const [expanded, setExpanded] = useState(new Set<number>());
  const allOpen = visible.every((row) => expanded.has(row.reviewIndex));
  const expandLabel = allOpen ? 'Collapse all' : 'Expand all';
  const disclosure = visible.length > 0 && (
    <Button
      className="proposal-expand-edits"
      variant="ghost"
      aria-label={expandLabel}
      title={expandLabel}
      onClick={() => setExpanded(new Set(allOpen ? [] : visible.map((row) => row.reviewIndex)))}
    >
      {allOpen ? (
        <ChevronsDownUp size={16} aria-hidden="true" />
      ) : (
        <ChevronsUpDown size={16} aria-hidden="true" />
      )}
      <span>{expandLabel}</span>
    </Button>
  );
  const rows = visible.length > 0 && (
    <div className="proposal-quick-rows">
      {visible.map((change) => (
        <ReviewChange
          key={change.reviewIndex}
          change={{ ...change, previewFields: previewFields(change, visible.length) }}
          namesById={namesById}
          caption="Proposed field changes"
          disclosure={{
            open: expanded.has(change.reviewIndex),
            toggle: () =>
              setExpanded((previous) => {
                const next = new Set(previous);
                if (next.has(change.reviewIndex)) next.delete(change.reviewIndex);
                else next.add(change.reviewIndex);
                return next;
              }),
          }}
        />
      ))}
    </div>
  );
  return { disclosure, rows };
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
  plannedLoad: PlannedLoad | null;
  collapsed: boolean;
  filtered: boolean;
}) {
  const changeIds = new Set(changes.map((change) => change.id));
  const datesLeft =
    plannedLoad?.movedOutWorkouts
      .filter(({ workoutId }) => changeIds.has(workoutId))
      .map(({ date }) => date) ?? [];
  const reviewed: ReviewedLoad = plannedLoad && {
    weekStartsOn: plannedLoad.weekStartsOn,
    byStart: new Map(plannedLoad.weeks.map((week) => [week.weekStart, week])),
    peak: chartPeakSeconds(plannedLoad.weeks),
  };
  const months = groupChangesByMonth(changes, datesLeft);
  const exceedsInlineLimit = changes.length > MONTH_GROUP_CHANGE_LIMIT;
  const collapseWeeks = collapsed || exceedsInlineLimit;
  if (months.filter((month) => month.month).length <= 2 && !exceedsInlineLimit)
    return (
      <ProposedEditsByWeek
        changes={changes}
        datesLeft={datesLeft}
        namesById={namesById}
        reviewed={reviewed}
        collapsed={collapsed}
        collapseMultipleWeeks={!filtered}
      />
    );
  return months.map((month) =>
    month.month ? (
      <ProposalMonth
        key={month.month}
        month={month}
        namesById={namesById}
        reviewed={reviewed}
        collapsed={!filtered || exceedsInlineLimit}
      />
    ) : (
      <ProposedEditsByWeek
        key="undated"
        changes={month.changes}
        datesLeft={month.datesLeft}
        namesById={namesById}
        reviewed={reviewed}
        collapsed={collapseWeeks}
      />
    ),
  );
}

function ProposalMonth({
  month,
  namesById,
  reviewed,
  collapsed,
}: {
  month: { month: string | null; changes: ProposalReviewItems; datesLeft: string[] };
  namesById: ProposalNames;
  reviewed: ReviewedLoad;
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
          reviewed={reviewed}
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
  reviewed,
  collapsed,
  collapseMultipleWeeks = false,
}: {
  collapsed: boolean;
  collapseMultipleWeeks?: boolean;
  changes: ProposalReviewItems;
  datesLeft: string[];
  namesById: ProposalNames;
  reviewed: ReviewedLoad;
}) {
  const { weekStartsOn } = useWorkspace();
  const weeks = groupChangesByWeek(changes, reviewed?.weekStartsOn ?? weekStartsOn, datesLeft);
  const multiple = collapseMultipleWeeks && weeks.filter((week) => week.weekStart).length > 1;
  return weeks.map((week) => {
    const startClosed = collapsed || (multiple && !!week.weekStart);
    // Review can add a moved workout's source week after the destination first renders.
    return (
      <ProposalWeek
        key={`${week.weekStart ?? 'undated'}-${startClosed}`}
        week={week}
        namesById={namesById}
        reviewed={reviewed}
        collapsed={startClosed}
      />
    );
  });
}

function ProposalWeek({
  week,
  namesById,
  reviewed,
  collapsed,
}: {
  week: { weekStart: string | null; changes: ProposalReviewItems; datesLeft: string[] };
  namesById: ProposalNames;
  reviewed: ReviewedLoad;
  collapsed: boolean;
}) {
  const { data } = useWorkspace();
  const [expanded, setExpanded] = useState(!collapsed);
  const weekLoad = week.weekStart ? reviewed?.byStart.get(week.weekStart) : undefined;
  const multi = !!weekLoad && !!reviewed && reviewed.byStart.size > 1;
  const compact = multi && week.changes.every(isQuickScanChange);
  const quick = useQuickScanRows(expanded && compact ? week.changes : [], namesById);
  const title = week.weekStart
    ? `Week of ${dateLabel(week.weekStart, { day: 'numeric', month: 'short', year: 'numeric' })}`
    : undatedGroupTitle(week.changes);
  return (
    <section className="proposal-week" data-scan={multi || undefined} aria-label={title}>
      <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary className="proposal-week-heading">
          <h4>
            {multi && <CalendarDays size={16} aria-hidden="true" />}
            {title}
          </h4>
          <GroupSummary
            changes={week.changes}
            movedOut={week.datesLeft.length}
            timeChange={multi && expanded ? weekTimeChange(weekLoad) : null}
          />
          {multi && !expanded && <WeekDuration load={weekLoad} />}
          <ChevronRight className="proposal-week-chevron" size={16} aria-hidden="true" />
        </summary>
        {expanded && weekLoad && (
          <div className={multi ? 'proposal-week-scan' : undefined}>
            <ProposalWeekLoad load={weekLoad} units={data.profile?.units ?? 'metric'} />
            {multi && <ProposalDayChart load={weekLoad} peak={reviewed.peak} />}
            {quick.disclosure}
          </div>
        )}
        {expanded &&
          (compact
            ? quick.rows
            : week.changes.map((change) => (
                <ProposalEdit key={change.reviewIndex} change={change} namesById={namesById} />
              )))}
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
  disclosure,
}: {
  change: ReviewEntityChange<ProposalDetails['changes'][number]> & { previewFields?: boolean };
  namesById: ProposalNames;
  caption: string;
  context?: boolean;
  disclosure?: { open: boolean; toggle: () => void };
}) {
  const { data } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const [localOpen, setLocalOpen] = useState(false);
  const expanded = disclosure?.open ?? localOpen;
  const record = change.after ?? change.before;
  const workout = change.entity === 'workout' ? (change.after ?? change.before) : null;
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
  const dateText =
    date && `${performedDateChanged ? 'Performed ' : ''}${dateLabel(date, proposalDateOptions)}`;
  const rows =
    expanded ||
    change.previewFields ||
    (disclosure && change.entity === 'workout' && changedMeasures(change.before, change.after))
      ? proposalRows(change, units, namesById, data.profile ? undefined : 'Unknown product')
      : [];
  const scan =
    disclosure && change.entity === 'workout'
      ? workoutScan(change.before, change.after, units, rows)
      : null;
  const summaryFacts = [
    change.readyForZwift && 'Ready for Zwift',
    !disclosure && dateText,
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
    scan?.title
      ? 'Sport change'
      : record &&
        'sport' in record &&
        record.sport &&
        (disclosure && workout ? workoutSport(workout) : sportLabel(record.sport)),
  ].filter(Boolean);
  const measures = [
    record &&
      'durationSeconds' in record &&
      record.durationSeconds != null &&
      duration(record.durationSeconds),
    record &&
      'distanceMeters' in record &&
      record.distanceMeters != null &&
      distance(record.distanceMeters, units),
  ].filter(Boolean);
  // Keep long descriptions in the full table, never truncate a comparison.
  const first = (disclosure && rows.find((row) => row.field === 'Duration')) || rows[0];
  const preview =
    !scan &&
    (!expanded || disclosure) &&
    change.previewFields &&
    first &&
    first.before.length + first.after.length <= 100 &&
    first;
  const ActionIcon = { create: Plus, update: Pencil, delete: Trash2 }[action];
  const single = !context && action !== 'update';
  const beforeLabel = context ? 'When the agent read it' : 'Before';
  const afterLabel = context ? 'Now' : 'After';
  const singleLabel = action === 'create' ? 'New value' : 'Will be removed';
  return (
    <details
      className="proposal-diff"
      data-type={type}
      data-action={action}
      open={expanded}
      onToggle={(event) => {
        const open = event.currentTarget.open;
        if (disclosure) {
          if (open !== disclosure.open) disclosure.toggle();
        } else setLocalOpen(open);
      }}
    >
      <summary className="proposal-diff-summary">
        <span className="proposal-row-copy">
          <span className="proposal-row-heading">
            <ProposalType type={type} workout={workout} compact={!!disclosure} />{' '}
            <span className="proposal-diff-title">{scan?.title ?? changeTitle(change)}</span>
          </span>
          {disclosure ? (
            <>
              <span className="proposal-row-info">
                <span className="proposal-diff-facts proposal-row-date">{dateText}</span>
                <span className="proposal-row-meta">
                  {summaryFacts.join(' · ') || typeLabels[type]}
                </span>
              </span>
              {scan?.preview ??
                (!preview && (
                  <span className="proposal-row-value">
                    {change.entity === 'note' &&
                    single &&
                    record &&
                    'body' in record &&
                    record.body ? (
                      <span className="proposal-note-excerpt">
                        {markdownToPlainText(record.body)}
                      </span>
                    ) : (
                      measures.join(' · ')
                    )}
                  </span>
                ))}
            </>
          ) : (
            <span className="proposal-diff-facts">
              {[...summaryFacts, ...measures].join(' · ')}
            </span>
          )}
          {preview && (
            <span className="proposal-field-preview">
              <span
                className={
                  disclosure && preview.field === 'Duration' ? 'sr-only' : 'proposal-preview-label'
                }
              >
                {preview.field}
              </span>{' '}
              <span className="sr-only">Before </span>
              {preview.before}
              <span aria-hidden="true"> → </span>
              <span className="sr-only"> After </span>
              <strong>{preview.after}</strong>
              {rows.length > 1 && (
                <span className="proposal-preview-more">
                  {disclosure ? '+' : ' · '}
                  {rows.length - 1}
                  <span className={disclosure ? 'sr-only' : undefined}>
                    {' '}
                    more {rows.length === 2 ? 'field' : 'fields'}
                  </span>
                </span>
              )}
            </span>
          )}
          {warnings.length > 0 && (
            <span className="proposal-diff-facts proposal-row-warning">
              <strong>Equipment availability</strong> · {warnings.join(' · ')}
            </span>
          )}
        </span>
        <Badge className={`badge proposal-action proposal-action-${action}`}>
          <ActionIcon size={13} aria-hidden="true" />
          {context
            ? { create: 'Created', update: 'Updated', delete: 'Deleted' }[action]
            : { create: 'Create', update: 'Update', delete: 'Delete' }[action]}
        </Badge>
        <ChevronRight className="proposal-row-chevron" size={16} aria-hidden="true" />
      </summary>
      {expanded && (
        <>
          {scan?.detail}
          <ReviewFields
            compact={!!scan?.detail && !workout?.completion && (single || !!scan.title)}
            count={rows.length}
          >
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
          </ReviewFields>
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

function ReviewFields({
  compact,
  count,
  children,
}: {
  compact: boolean;
  count: number;
  children: React.ReactNode;
}) {
  if (!compact) return children;
  return (
    <details className="review-technical proposal-all-fields">
      <summary>All fields ({count})</summary>
      {children}
    </details>
  );
}
