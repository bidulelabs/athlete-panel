'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, MapPin, X } from 'lucide-react';
import {
  Button,
  dateLabel,
  earliestAnchorDate,
  Input,
  latestAnchorDate,
  NativeSelect,
  NativeSelectOption,
  orderedWeekdays,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  useWorkspaceMobile,
  type WeekStartsOn,
} from '@athlete-panel/ui';
import { monthWeeks, moveDays, moveMonth } from './month-dates';
import './month-picker.css';

// Reuse the full-date formatter for all 28–42 buttons in the month grid.
const fullDate = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const months = Array.from({ length: 12 }, (_, index) =>
  dateLabel('2000-' + String(index + 1).padStart(2, '0') + '-01', { month: 'long' }),
);

function isValidYear(value: string) {
  return /^\d{1,4}$/.test(value) && Number(value) > 0;
}

function CalendarArrow({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  // An arrow that reaches a date limit can keep focus until the next Tab.
  return (
    <Button
      variant="ghost"
      size="icon"
      className="calendar-nav-arrow"
      aria-label={label}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : undefined}
      onClick={disabled ? undefined : onClick}
    >
      {children}
    </Button>
  );
}

function MonthGrid({
  initialCursor,
  selectedDate,
  today,
  weekStartsOn,
  onChoose,
}: {
  initialCursor: string;
  selectedDate: string | null;
  today: string;
  weekStartsOn: WeekStartsOn;
  onChoose: (date: string) => void;
}) {
  const [cursor, setCursor] = useState(initialCursor);
  const [yearText, setYearText] = useState(initialCursor.slice(0, 4));
  const grid = useRef<HTMLTableElement>(null);
  const focusDay = useRef(false);
  const year = Number(cursor.slice(0, 4));
  const month = Number(cursor.slice(5, 7)) - 1;
  const validYear = isValidYear(yearText);
  const shortYearDraft = validYear && yearText.length < 4;
  const shortYearOffset = shortYearDraft ? Number(yearText) - year : 0;
  const changeDate = (date: string) => {
    setCursor(date);
    setYearText(date.slice(0, 4));
  };
  const applyYear = (value: string) => {
    const next = moveMonth(cursor, Number(value), month);
    changeDate(next);
    return next;
  };
  const commitShortYear = () => (shortYearDraft ? applyYear(yearText) : cursor);
  const focusCursor = () =>
    grid.current
      ?.querySelector<HTMLButtonElement>('button[tabindex="0"]')
      ?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    if (focusDay.current) focusCursor();
    focusDay.current = false;
  }, [cursor]);
  function handleGridKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const column = (new Date(cursor + 'T12:00:00Z').getUTCDay() - weekStartsOn + 7) % 7;
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -column,
      End: 6 - column,
    };
    let next: string;
    if (event.key in steps) next = moveDays(cursor, steps[event.key]!);
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      const offset = event.key === 'PageUp' ? -1 : 1;
      next = moveMonth(cursor, year, month + offset * (event.shiftKey ? 12 : 1));
    } else return;
    event.preventDefault();
    focusDay.current = next !== cursor;
    changeDate(next);
  }
  return (
    <>
      <div className="calendar-month-controls">
        <NativeSelect
          aria-label="Calendar month"
          value={month}
          onChange={(event) => changeDate(moveMonth(cursor, year, Number(event.target.value)))}
        >
          {months.map((name, index) => (
            <NativeSelectOption key={name} value={index}>
              {name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Input
          aria-label="Calendar year"
          aria-invalid={!validYear}
          aria-describedby={!validYear ? 'calendar-year-error' : undefined}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={yearText}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (value.length === 4 && isValidYear(value)) applyYear(value);
            else setYearText(value);
          }}
          onBlur={commitShortYear}
          onKeyDown={(event) => {
            if (!validYear) return;
            if (event.key === 'Tab') {
              // Update the grid before the sheet moves focus to the next control.
              commitShortYear();
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (commitShortYear() === cursor) focusCursor();
              else focusDay.current = true;
            }
          }}
        />
        <CalendarArrow
          label="Previous month"
          disabled={cursor.slice(0, 7) === earliestAnchorDate.slice(0, 7)}
          onClick={() => changeDate(moveMonth(cursor, year, month - 1))}
        >
          <ChevronLeft />
        </CalendarArrow>
        <CalendarArrow
          label="Next month"
          disabled={cursor.slice(0, 7) === latestAnchorDate.slice(0, 7)}
          onClick={() => changeDate(moveMonth(cursor, year, month + 1))}
        >
          <ChevronRight />
        </CalendarArrow>
      </div>
      {!validYear && (
        <p className="calendar-year-error" id="calendar-year-error" role="status">
          Enter a year from 1 to 9999.
        </p>
      )}
      <table
        className="calendar-month-grid"
        ref={grid}
        role="grid"
        aria-label={months[month] + ' ' + year}
      >
        <thead>
          <tr>
            {orderedWeekdays(weekStartsOn).map((day) => (
              <th key={day} scope="col" abbr={day}>
                {day.slice(0, 2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(cursor, weekStartsOn, shortYearOffset).map((week) => (
            <tr key={week[3]!.date}>
              {week.map(({ date, day, outside, selectableDate }) => (
                <td key={day} aria-selected={date !== null && date === selectedDate}>
                  {date && (
                    <button
                      type="button"
                      tabIndex={date === cursor && validYear ? 0 : -1}
                      disabled={!selectableDate || !validYear}
                      data-outside={outside || undefined}
                      data-cursor={date === cursor || undefined}
                      aria-label={fullDate.format(new Date(date + 'T12:00:00Z'))}
                      aria-current={date === today ? 'date' : undefined}
                      onKeyDown={handleGridKey}
                      onMouseDown={(event) => {
                        // A short year is still a draft. Keep its day under the pointer until the click or tap completes.
                        if (shortYearOffset && event.button === 0) event.preventDefault();
                      }}
                      onClick={() => selectableDate && onChoose(selectableDate)}
                    >
                      {day}
                    </button>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="calendar-picker-caption" aria-live="polite" aria-atomic="true">
        <MapPin size={14} aria-hidden="true" />
        {fullDate.format(new Date(cursor + 'T12:00:00Z'))}
      </div>
    </>
  );
}

function MonthPicker({
  today,
  initialCursor,
  selectedDate,
  chooseDate,
  weekStartsOn,
}: MonthPickerProps) {
  const isMobile = useWorkspaceMobile();
  const [open, setOpen] = useState(false);
  const [openingDate, setOpeningDate] = useState(initialCursor);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const choice = useRef<string | null>(null);
  // Hold the presentation stable if the viewport changes while the picker is open.
  const [sheet, setSheet] = useState(isMobile);
  const mobile = open ? sheet : isMobile;
  const onOpenChange = (next: boolean) => {
    if (next) {
      setOpeningDate(initialCursor);
      setSheet(isMobile);
      choice.current = null;
    }
    setOpen(next);
  };
  const contentProps = {
    ref: panel,
    className: 'calendar-month-picker',
    onOpenAutoFocus: (event: Event) => {
      event.preventDefault();
      panel.current
        ?.querySelector<HTMLButtonElement>('button[tabindex="0"]')
        ?.focus({ preventScroll: true });
    },
    onCloseAutoFocus: (event: Event) => {
      const date = choice.current;
      if (!date) return;
      event.preventDefault();
      choice.current = null;
      trigger.current?.focus({ preventScroll: true });
      chooseDate(date);
    },
  };
  const pickerTrigger = (
    <Button ref={trigger} variant="outline" className="calendar-picker-trigger">
      <CalendarDays />
      Go to date
      <ChevronDown />
    </Button>
  );
  const closeButton = (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Close date picker"
      onClick={() => setOpen(false)}
    >
      <X />
    </Button>
  );
  const grid = (
    <MonthGrid
      initialCursor={openingDate}
      selectedDate={selectedDate}
      today={today}
      weekStartsOn={weekStartsOn}
      onChoose={(date) => {
        choice.current = date;
        setOpen(false);
      }}
    />
  );
  const heading = (
    <div className="calendar-picker-heading">
      {mobile ? <SheetTitle>Go to date</SheetTitle> : <h2>Go to date</h2>}
      {closeButton}
    </div>
  );
  if (mobile)
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetTrigger asChild>{pickerTrigger}</SheetTrigger>
        <SheetContent
          {...contentProps}
          side="bottom"
          showCloseButton={false}
          aria-describedby={undefined}
        >
          {heading}
          {grid}
        </SheetContent>
      </Sheet>
    );
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{pickerTrigger}</PopoverTrigger>
      <PopoverContent
        {...contentProps}
        align="start"
        sideOffset={8}
        collisionPadding={8}
        aria-label="Go to date"
      >
        {heading}
        {grid}
      </PopoverContent>
    </Popover>
  );
}

type MonthPickerProps = {
  weekStartsOn: WeekStartsOn;
  today: string;
  initialCursor: string;
  selectedDate: string | null;
  chooseDate: (date: string) => void;
};

export function CalendarNavigation({
  goToToday,
  stepWeek,
  canStepBack,
  canStepForward,
  dateNavigationReady,
  ...picker
}: MonthPickerProps & {
  dateNavigationReady: boolean;
  goToToday: () => void;
  stepWeek: (direction: -1 | 1) => void;
  canStepBack: boolean;
  canStepForward: boolean;
}) {
  return (
    <fieldset className="calendar-nav-controls" disabled={!dateNavigationReady}>
      <div className="calendar-week-controls" role="group" aria-label="Week navigation">
        <CalendarArrow label="Previous week" disabled={!canStepBack} onClick={() => stepWeek(-1)}>
          <ChevronLeft />
        </CalendarArrow>
        <Button variant="ghost" onClick={goToToday}>
          Today
        </Button>
        <CalendarArrow label="Next week" disabled={!canStepForward} onClick={() => stepWeek(1)}>
          <ChevronRight />
        </CalendarArrow>
      </div>
      <MonthPicker {...picker} />
    </fieldset>
  );
}
