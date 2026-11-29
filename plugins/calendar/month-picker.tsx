'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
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
  useWorkspace,
  type WeekStartsOn,
} from '@athlete-panel/ui';
import { monthWeeks, moveDays, moveMonth } from './month-dates';
import './month-picker.css';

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

function MonthGrid({
  initialDate,
  today,
  weekStartsOn,
  onChoose,
}: {
  initialDate: string;
  today: string;
  weekStartsOn: WeekStartsOn;
  onChoose: (date: string) => void;
}) {
  const [cursor, setCursor] = useState(initialDate);
  const [yearText, setYearText] = useState(initialDate.slice(0, 4));
  const grid = useRef<HTMLTableElement>(null);
  const focusDay = useRef(false);
  const yearEditDate = useRef(initialDate);
  const year = Number(cursor.slice(0, 4));
  const month = Number(cursor.slice(5, 7)) - 1;
  const validYear = /^\d{1,4}$/.test(yearText) && Number(yearText) > 0;
  const changeDate = (date: string) => {
    setCursor(date);
    setYearText(date.slice(0, 4));
  };
  useLayoutEffect(() => {
    if (focusDay.current)
      grid.current
        ?.querySelector<HTMLButtonElement>('button[tabindex="0"]')
        ?.focus({ preventScroll: true });
    focusDay.current = false;
  }, [cursor]);
  function handleGridKey(event: KeyboardEvent<HTMLButtonElement>) {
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
          onFocus={() => {
            yearEditDate.current = cursor;
          }}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={yearText}
          onChange={(event) => {
            const text = event.target.value;
            setYearText(text);
            if (/^\d{1,4}$/.test(text) && Number(text) > 0)
              setCursor(moveMonth(yearEditDate.current, Number(text), month));
          }}
          onBlur={() => {
            if (validYear) setYearText(cursor.slice(0, 4));
          }}
          onKeyDown={(event) => {
            if (validYear && event.key === 'Enter')
              grid.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label="Previous month"
          disabled={cursor.slice(0, 7) === earliestAnchorDate.slice(0, 7)}
          onClick={() => changeDate(moveMonth(cursor, year, month - 1))}
        >
          <ChevronLeft />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Next month"
          disabled={cursor.slice(0, 7) === latestAnchorDate.slice(0, 7)}
          onClick={() => changeDate(moveMonth(cursor, year, month + 1))}
        >
          <ChevronRight />
        </Button>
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
          {monthWeeks(cursor, weekStartsOn).map((week) => (
            <tr key={week[3]!.date}>
              {week.map(({ date, day, outside, disabled }) => (
                <td key={day} aria-selected={date === initialDate}>
                  {date && (
                    <button
                      type="button"
                      tabIndex={date === cursor && validYear ? 0 : -1}
                      disabled={disabled || !validYear}
                      data-outside={outside || undefined}
                      data-cursor={date === cursor || undefined}
                      aria-label={fullDate.format(new Date(date + 'T12:00:00Z'))}
                      aria-current={date === today ? 'date' : undefined}
                      onKeyDown={handleGridKey}
                      onClick={() => onChoose(date)}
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
  initialDate,
  navigate,
}: {
  today: string;
  initialDate: string;
  navigate: (date: string) => void;
}) {
  const { isMobile, weekStartsOn } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [openingDate, setOpeningDate] = useState(initialDate);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const choice = useRef<string | null>(null);
  // Hold the presentation stable if the viewport changes while the picker is open.
  const [sheet, setSheet] = useState(isMobile);
  const mobile = open ? sheet : isMobile;
  const onOpenChange = (next: boolean) => {
    if (next) {
      setOpeningDate(initialDate);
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
      navigate(date);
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
      initialDate={openingDate}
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

export function CalendarNavigation({
  today,
  initialDate,
  navigate,
  stepWeek,
  canStepBack,
  canStepForward,
}: {
  today: string;
  initialDate: string;
  navigate: (date: string) => void;
  stepWeek: (direction: -1 | 1) => void;
  canStepBack: boolean;
  canStepForward: boolean;
}) {
  const { dateNavigationReady } = useWorkspace();
  return (
    <fieldset className="calendar-nav-controls" disabled={!dateNavigationReady}>
      <div className="calendar-week-controls" role="group" aria-label="Week navigation">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Previous week"
          disabled={!canStepBack}
          onClick={() => stepWeek(-1)}
        >
          <ChevronLeft />
        </Button>
        <Button variant="ghost" onClick={() => navigate(today)}>
          Today
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Next week"
          disabled={!canStepForward}
          onClick={() => stepWeek(1)}
        >
          <ChevronRight />
        </Button>
      </div>
      <MonthPicker today={today} initialDate={initialDate} navigate={navigate} />
    </fieldset>
  );
}
