'use client';

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  earliestAnchorDate,
  latestAnchorDate,
  startOfWeek,
  type WeekStartsOn,
} from '@athlete-panel/ui/calendar-dates';
import { moveDays } from './month-dates';

type NavigationAction = 'pick' | 'week' | 'today';

/** Scroll only an explicitly requested date, after its range has loaded. */
export function useCalendarNavigation({
  calendarRef,
  today,
  anchorDate,
  from,
  setFrom,
  weekStartsOn,
  onNavigate,
}: {
  calendarRef: RefObject<HTMLElement | null>;
  today: string;
  anchorDate?: string;
  from: string;
  setFrom: (date: string) => boolean;
  weekStartsOn: WeekStartsOn;
  onNavigate?: () => void;
}) {
  const navigationRef = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<{ anchor: string; action: NavigationAction } | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [visibleWeek, setVisibleWeek] = useState(from);

  useLayoutEffect(() => {
    const calendar = calendarRef.current;
    const navigation = navigationRef.current;
    if (!calendar || !navigation) return;
    const weeks = Array.from(calendar.querySelectorAll<HTMLElement>('[data-week-start]'));
    const headings = weeks.map((week) => week.querySelector<HTMLElement>('.week-summary-heading')!);
    let frame = 0;
    const updateVisibleWeek = () => {
      const edge = navigation.getBoundingClientRect().bottom;
      const index = weeks.findIndex(
        (week, i) => week.getBoundingClientRect().bottom > edge + headings[i]!.offsetHeight,
      );
      const active = index < 0 ? weeks.length - 1 : index;
      if (!weeks[active]) return;
      setVisibleWeek(weeks[active].dataset.weekStart!);
    };
    const measure = () => {
      calendar.style.setProperty('--calendar-sticky-height', navigation.offsetHeight + 'px');
      weeks.forEach((week, index) => {
        week.style.setProperty('--week-heading-height', headings[index]!.offsetHeight + 'px');
      });
      updateVisibleWeek();
    };
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          updateVisibleWeek();
        });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(navigation);
    for (const heading of headings) observer.observe(heading);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [calendarRef, from]);

  useEffect(() => {
    if (!target || startOfWeek(target.anchor, weekStartsOn) !== from) return;
    const date = target.action === 'week' ? from : target.anchor;
    const calendar = calendarRef.current;
    const day =
      calendar?.querySelector<HTMLElement>('[data-date="' + date + '"]') ??
      calendar?.querySelector<HTMLElement>(
        '[data-week-start="' + from + '"] .calendar-unavailable',
      );
    if (!day) return;
    if (target.action === 'pick') {
      setSelectedDate(date);
      day.focus({ preventScroll: true });
    }
    day.scrollIntoView({ block: 'start', behavior: 'instant' });
    setTarget(null);
  }, [calendarRef, from, target, weekStartsOn]);

  const navigate = (anchor: string, action: NavigationAction) => {
    if (setFrom(anchor)) {
      onNavigate?.();
      setTarget({ anchor, action });
    }
  };
  const initialCursor = [selectedDate, anchorDate].find(
    (date) => date && startOfWeek(date, weekStartsOn) === visibleWeek,
  );
  return {
    navigationRef,
    selectedDate,
    // Loaded week starts can extend past the first or last selectable anchor.
    initialCursor: initialCursor ?? moveDays(visibleWeek, 0),
    canStepBack: visibleWeek > startOfWeek(earliestAnchorDate, weekStartsOn),
    canStepForward: visibleWeek < startOfWeek(latestAnchorDate, weekStartsOn),
    chooseDate: (date: string) => navigate(date, 'pick'),
    goToToday: () => navigate(today, 'today'),
    stepWeek: (direction: -1 | 1) => navigate(moveDays(visibleWeek, 7 * direction), 'week'),
  };
}
