'use client';

import { useState } from 'react';
import { WifiOff } from 'lucide-react';
import { addDays, localDate } from '@athlete-panel/ui';
import { isCalendarAnchor, startOfWeek } from '@athlete-panel/ui/calendar-dates';
import { WorkoutReviewPanel } from '../../training/public/client';
import { ReviewCard } from '../cards';
import { CalendarDayCell, CalendarGrid } from '../grid';
import { SavedWeekSummary } from '../weekly-summary';
import { OfflineCalendarDetails } from './details';
import { useSavedCalendar } from './use-saved-calendar';

export function SavedCalendar({
  initialDate,
  selectedId: controlledId,
  onSelect: changeSelection,
  onDateChange,
  standalone = false,
}: {
  initialDate?: string;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onDateChange?: (date: string) => void;
  standalone?: boolean;
}) {
  const [localId, setLocalId] = useState<string | null>(() =>
    standalone ? new URLSearchParams(location.search).get('workout') : null,
  );
  const selectedId = changeSelection ? (controlledId ?? null) : localId;
  const onSelect = changeSelection ?? setLocalId;
  const [date, setDate] = useState(() => {
    const requested = standalone ? new URLSearchParams(location.search).get('date') : null;
    return requested && isCalendarAnchor(requested) ? requested : initialDate;
  });
  const { calendar, remove } = useSavedCalendar(standalone, date, selectedId);
  const preview = standalone && location.pathname === '/offline-calendar.html' && navigator.onLine;
  const banner = (
    <div className="offline-calendar-banner">
      <WifiOff size={18} aria-hidden="true" />
      <div>
        <strong role="status">{preview ? 'Viewing your saved calendar' : 'You’re offline'}</strong>
        {calendar && <span>Saved workouts are read-only.</span>}
      </div>
      {calendar && (
        <OfflineCalendarDetails
          saved={calendar}
          onRemove={async () => {
            await remove();
            onSelect(null);
          }}
        />
      )}
    </div>
  );
  if (!calendar)
    return (
      <section className="calendar-workspace" aria-label="Training calendar workspace">
        <header className="calendar-toolbar">
          <h1>Training calendar</h1>
        </header>
        {banner}
        <p role="status">
          {calendar === undefined
            ? 'Opening saved calendar…'
            : 'No saved calendar available. Open Athlete Panel online while signed in to prepare your five weeks.'}
        </p>
      </section>
    );
  const today = localDate(new Date(), calendar.timezone);
  const weekStartsOn = new Date(calendar.from + 'T12:00:00Z').getUTCDay() === 0 ? 0 : 1;
  const from = startOfWeek(date ?? today, weekStartsOn);
  const { workouts } = calendar;
  const selected = workouts.find((w) => w.id === selectedId);
  return (
    <CalendarGrid
      from={from}
      anchorDate={date ?? today}
      weekStartsOn={weekStartsOn}
      timezone={calendar.timezone}
      savedRange={calendar}
      banner={banner}
      setDate={(value) => {
        if (!isCalendarAnchor(value)) return false;
        setDate(value);
        onDateChange?.(value);
        return true;
      }}
      renderWeek={(start) => {
        const end = addDays(start, 6);
        return (
          <SavedWeekSummary
            start={start}
            end={end}
            today={today}
            workouts={workouts.filter((w) => w.date >= start && w.date <= end)}
            units={calendar.units}
          />
        );
      }}
      renderDay={(day, today, selectedDate) => {
        const sessions = workouts.filter((w) => w.date === day);
        return (
          <CalendarDayCell
            key={day}
            selectedDate={selectedDate}
            today={today}
            date={day}
            empty={!sessions.length}
          >
            {sessions.map((w) => (
              <ReviewCard
                key={w.id}
                workout={w}
                plannedDate={day}
                units={calendar.units}
                selected={w.id === selectedId}
                onClick={() => onSelect(w.id)}
              />
            ))}
          </CalendarDayCell>
        );
      }}
      inspector={
        selected && (
          <WorkoutReviewPanel
            workout={selected}
            date={selected.date}
            units={calendar.units}
            onClose={() => onSelect(null)}
          />
        )
      }
    />
  );
}
