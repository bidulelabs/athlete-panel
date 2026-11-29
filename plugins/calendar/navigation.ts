'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { earliestAnchorDate, latestAnchorDate, startOfWeek, useWorkspace } from '@athlete-panel/ui';
import { moveDays } from './month-dates';

/** Scroll only an explicitly requested date, after its range has loaded. */
export function useCalendarNavigation(onNavigate: () => void) {
  const { anchorDate, from, setFrom, weekStartsOn } = useWorkspace();
  const calendarRef = useRef<HTMLElement>(null);
  const navigationRef = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [visibleWeek, setVisibleWeek] = useState(from);

  useLayoutEffect(() => {
    const calendar = calendarRef.current;
    const navigation = navigationRef.current;
    if (!calendar || !navigation) return;
    const root = document.documentElement;
    const previousPadding = root.style.scrollPaddingTop;
    const weeks = Array.from(calendar.querySelectorAll<HTMLElement>('[data-week-start]'));
    const headings = weeks.map((week) => week.querySelector<HTMLElement>('.week-summary-heading')!);
    let frame = 0;
    const measure = () => {
      frame = 0;
      const offset = parseFloat(getComputedStyle(navigation).top) || 0;
      const height = navigation.offsetHeight;
      calendar.style.setProperty('--calendar-sticky-height', height + 'px');
      const edge = navigation.getBoundingClientRect().bottom;
      const index = weeks.findIndex(
        (week, i) => week.getBoundingClientRect().bottom > edge + headings[i]!.offsetHeight,
      );
      const active = index < 0 ? weeks.length - 1 : index;
      if (!weeks[active]) return;
      setVisibleWeek(weeks[active].dataset.weekStart!);
      root.style.scrollPaddingTop = offset + height + headings[active]!.offsetHeight + 8 + 'px';
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(navigation);
    for (const heading of headings) observer.observe(heading);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      root.style.scrollPaddingTop = previousPadding;
    };
  }, [from]);

  useEffect(() => {
    if (!target || startOfWeek(target, weekStartsOn) !== from) return;
    const day = calendarRef.current?.querySelector<HTMLElement>('[data-date="' + target + '"]');
    const navigation = navigationRef.current;
    if (!day || !navigation) return;
    const heading = day
      .closest('.calendar-week')!
      .querySelector<HTMLElement>('.week-summary-heading')!;
    const offset = parseFloat(getComputedStyle(navigation).top) || 0;
    document.documentElement.style.scrollPaddingTop =
      offset + navigation.offsetHeight + heading.offsetHeight + 8 + 'px';
    setSelectedDate(target);
    day.focus({ preventScroll: true });
    day.scrollIntoView({ block: 'start', behavior: 'instant' });
    setTarget(null);
  }, [from, target, weekStartsOn]);

  const navigate = (date: string) => {
    if (setFrom(date)) {
      onNavigate();
      setTarget(date);
    }
  };
  const initialDate = [selectedDate, anchorDate].find(
    (date) => date && startOfWeek(date, weekStartsOn) === visibleWeek,
  );
  return {
    calendarRef,
    navigationRef,
    navigate,
    selectedDate,
    initialDate: initialDate ?? moveDays(visibleWeek, 0),
    canStepBack: visibleWeek > startOfWeek(earliestAnchorDate, weekStartsOn),
    canStepForward: visibleWeek < startOfWeek(latestAnchorDate, weekStartsOn),
    stepWeek: (direction: -1 | 1) => navigate(moveDays(visibleWeek, 7 * direction)),
  };
}
