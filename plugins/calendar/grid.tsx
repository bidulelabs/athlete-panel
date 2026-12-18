'use client';

import { Button, addDays, dateLabel, localDate } from '@athlete-panel/ui';
import type { WeekStartsOn } from '@athlete-panel/ui/calendar-dates';
import { Plus } from 'lucide-react';
import { useRef, type DragEventHandler, type ReactNode, type RefObject } from 'react';
import { CalendarNavigation } from './month-picker';
import { formatWeekRange } from './month-dates';
import { useCalendarNavigation, type PhoneCalendarPosition } from './navigation';
import './layout.css';

export function CalendarDayCell({
  date,
  today,
  empty,
  selectedDate,
  drop,
  onQuickAdd,
  children,
}: {
  date: string;
  today: string;
  empty: boolean;
  selectedDate: string | null;
  drop?: {
    targeted: boolean;
    unavailable?: string;
    onDragOver: DragEventHandler<HTMLDivElement>;
    onDragLeave: DragEventHandler<HTMLDivElement>;
    onDrop: DragEventHandler<HTMLDivElement>;
  };
  onQuickAdd?: (date: string) => void;
  children: ReactNode;
}) {
  return (
    <div
      className={`calendar-day ${date === today ? 'is-today' : ''} ${empty ? 'is-empty' : ''}`}
      data-date={date}
      data-selected={date === selectedDate || undefined}
      tabIndex={-1}
      aria-current={date === today ? 'date' : undefined}
      aria-describedby={date === selectedDate ? 'calendar-selected-day' : undefined}
      data-drop-unavailable={drop?.unavailable ? true : undefined}
      data-drop-target={drop?.targeted || undefined}
      onDragOver={drop?.onDragOver}
      onDragLeave={drop?.onDragLeave}
      onDrop={drop?.onDrop}
      role="group"
      aria-label={dateLabel(date, { weekday: 'long', day: 'numeric', month: 'long' })}
    >
      <div className="calendar-day-head">
        <span className="week-mobile-label">{dateLabel(date, { weekday: 'short' })}</span>
        <span className="day-number">{Number(date.slice(-2))}</span>
        {date === selectedDate && (
          <span id="calendar-selected-day" className="calendar-selected-label">
            Selected
          </span>
        )}
        {onQuickAdd && (
          <Button
            variant="ghost"
            size="icon"
            className="icon-button calendar-day-rail-add"
            aria-label={`Add to ${dateLabel(date)}`}
            onClick={() => onQuickAdd(date)}
          >
            <Plus size={13} />
          </Button>
        )}
      </div>
      {drop?.targeted && drop.unavailable && (
        <span className="calendar-drop-reason">{drop.unavailable}</span>
      )}
      <div className="calendar-day-content">
        {children}
        {onQuickAdd && (
          <Button
            variant="unstyled"
            className="calendar-day-add"
            aria-label={`Add to ${dateLabel(date)}`}
            onClick={() => onQuickAdd(date)}
          >
            <Plus size={14} />
            <span>Add</span>
          </Button>
        )}
      </div>
    </div>
  );
}

export function CalendarGrid({
  from,
  anchorDate,
  dateNavigationReady = true,
  calendarRef: externalRef,
  phonePosition,
  onNavigate,
  navigationStatus,
  onDragEnd,
  todayBanner,
  headerExtensions,
  weekStartsOn,
  timezone,
  setDate,
  toolbarAction,
  banner,
  beforeWeeks,
  footerDetails,
  renderWeek,
  renderDay,
  extensions,
  inspector,
  savedRange,
}: {
  from: string;
  anchorDate?: string;
  dateNavigationReady?: boolean;
  calendarRef?: RefObject<HTMLElement | null>;
  phonePosition?: RefObject<PhoneCalendarPosition | null>;
  onNavigate?: () => void;
  navigationStatus?: ReactNode;
  onDragEnd?: DragEventHandler<HTMLDivElement>;
  todayBanner?: ReactNode;
  headerExtensions?: ReactNode;
  weekStartsOn: WeekStartsOn;
  timezone?: string;
  setDate: (date: string) => boolean;
  toolbarAction?: ReactNode;
  banner?: ReactNode;
  beforeWeeks?: ReactNode;
  footerDetails?: ReactNode;
  renderWeek: (start: string, week: number) => ReactNode;
  renderDay: (date: string, today: string, selectedDate: string | null) => ReactNode;
  extensions?: ReactNode;
  inspector?: ReactNode;
  savedRange?: { from: string; to: string };
}) {
  const ownRef = useRef<HTMLElement>(null);
  const calendarRef = externalRef ?? ownRef;
  const today = localDate(new Date(), timezone);
  const { navigationRef, selectedDate, ...navigation } = useCalendarNavigation({
    calendarRef,
    from,
    anchorDate: dateNavigationReady ? anchorDate : undefined,
    today,
    weekStartsOn,
    setFrom: setDate,
    onNavigate,
    phonePosition,
  });
  const layout = `calendar-layout ${inspector ? '' : 'no-inspector'}`;
  return (
    <section
      ref={calendarRef}
      className="calendar-workspace"
      aria-label="Training calendar workspace"
    >
      <header className="calendar-toolbar">
        <h1>Training calendar</h1>
        {toolbarAction}
      </header>
      {todayBanner}
      {headerExtensions}
      {banner}
      <div ref={navigationRef} className="calendar-sticky">
        <nav className="calendar-navigation" aria-label="Calendar date navigation">
          <CalendarNavigation
            today={today}
            selectedDate={selectedDate}
            weekStartsOn={weekStartsOn}
            dateNavigationReady={dateNavigationReady}
            {...navigation}
          />
        </nav>
        {navigationStatus}
        <div className={layout}>
          <div className="calendar-weekdays">
            {Array.from({ length: 7 }, (_, i) =>
              dateLabel(addDays(from, i), { weekday: 'short' }),
            ).map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
        </div>
      </div>
      {beforeWeeks}
      <div className={layout}>
        <div className="calendar-main" onDragEnd={onDragEnd}>
          {[0, 1, 2].map((week) => {
            const start = addDays(from, week * 7);
            const covered = !savedRange || (start >= savedRange.from && start <= savedRange.to);
            return (
              <section
                className="calendar-week"
                data-week-start={start}
                key={start}
                aria-label={`Week of ${dateLabel(start)}`}
              >
                {covered ? (
                  <>
                    {renderWeek(start, week)}
                    <div className="calendar-days">
                      {Array.from({ length: 7 }, (_, i) =>
                        renderDay(addDays(start, i), today, selectedDate),
                      )}
                    </div>
                  </>
                ) : (
                  <div className="calendar-unavailable" tabIndex={-1}>
                    <strong className="week-summary-heading">
                      {formatWeekRange(start, addDays(start, 6))}
                    </strong>
                    <span>Unavailable offline</span>
                  </div>
                )}
              </section>
            );
          })}
          <footer>
            <div className="calendar-footer">
              <span>
                Calendar timezone ·{' '}
                {timezone ?? <a href="/settings?tab=profile">Set your timezone in profile</a>}
              </span>
              <span>Your training stays on this instance</span>
            </div>
            {footerDetails}
          </footer>
          {extensions}
        </div>
        {inspector}
      </div>
    </section>
  );
}
