'use client';

import { useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { WifiOff } from 'lucide-react';
import {
  PublicDemoContext,
  addDays,
  localDate,
  workspaceMobileQuery,
  type CalendarReview,
} from '@athlete-panel/ui';
import { isCalendarAnchor, startOfWeek } from '@athlete-panel/ui/calendar-dates';
import { readOfflineFile } from './storage';
import { FileReaderContext, WorkoutReviewPanel } from '../../training/public/client';
import { ReviewCard } from '../cards';
import { CalendarDayCell, CalendarGrid } from '../grid';
import { readPhoneCalendarPosition, type PhoneCalendarPosition } from '../navigation';
import { SavedWeekSummary } from '../weekly-summary';
import { OfflineCalendarDetails } from './details';
import { restrictSavedLinks } from './snapshot';
import { useSavedCalendar } from './use-saved-calendar';

export function SavedCalendar({
  initialDate,
  initialWorkoutId = null,
  phonePosition,
  selectedId: controlledId,
  onSelect: changeSelection,
  onDateChange,
  standalone = false,
  readSavedReview,
}: {
  initialDate?: string;
  initialWorkoutId?: string | null;
  phonePosition?: RefObject<PhoneCalendarPosition | null>;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onDateChange?: (date: string) => void;
  standalone?: boolean;
  readSavedReview?: RefObject<(() => CalendarReview) | null>;
}) {
  const liveDemo = useContext(PublicDemoContext);
  const [localId, setLocalId] = useState(initialWorkoutId);
  const selectedId = changeSelection ? (controlledId ?? null) : localId;
  const onSelect = changeSelection ?? setLocalId;
  const [date, setDate] = useState(initialDate);
  const calendarRef = useRef<HTMLElement>(null);
  const { calendar, remove } = useSavedCalendar(standalone, readReview);
  function readReview(): CalendarReview {
    const workoutDate = window.matchMedia(workspaceMobileQuery).matches
      ? calendar?.workouts.find((workout) => workout.id === selectedId)?.date
      : undefined;
    return {
      date: workoutDate ?? readPhoneCalendarPosition(calendarRef.current)?.date ?? date,
      workoutId: selectedId,
    };
  }
  useLayoutEffect(() => {
    if (!readSavedReview) return;
    readSavedReview.current = readReview;
    return () => {
      readSavedReview.current = null;
    };
  });
  useEffect(() => {
    if (calendar && !date && window.matchMedia(workspaceMobileQuery).matches)
      setDate(localDate(new Date(), calendar.timezone));
  }, [calendar, date]);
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
    <PublicDemoContext.Provider value={restrictSavedLinks(liveDemo, calendar.publicDemo)}>
      <CalendarGrid
        calendarRef={calendarRef}
        phonePosition={phonePosition}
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
            <FileReaderContext.Provider value={readOfflineFile}>
              <WorkoutReviewPanel
                attachments={calendar.files?.filter((l) => l.workoutId === selected.id)}
                key={selected.id}
                workout={selected}
                date={selected.date}
                units={calendar.units}
                onClose={() => onSelect(null)}
              />
            </FileReaderContext.Provider>
          )
        }
      />
    </PublicDemoContext.Provider>
  );
}
