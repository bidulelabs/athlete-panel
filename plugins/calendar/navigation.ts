'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { workspaceMobileQuery } from '@athlete-panel/ui';
import {
  earliestAnchorDate,
  latestAnchorDate,
  startOfWeek,
  type WeekStartsOn,
} from '@athlete-panel/ui/calendar-dates';
import { moveDays } from './month-dates';

type NavigationAction = 'pick' | 'week' | 'today';

export interface PhoneCalendarPosition {
  from: string;
  date: string;
  top: number;
}

/** Read the visible day when switching between the online and saved grids. */
export function readPhoneCalendarPosition(
  calendar: HTMLElement | null,
): PhoneCalendarPosition | null {
  if (!calendar || !window.matchMedia(workspaceMobileQuery).matches) return null;
  const from = calendar.querySelector<HTMLElement>('[data-week-start]')?.dataset.weekStart;
  if (!from) return null;
  for (const day of calendar.querySelectorAll<HTMLElement>('[data-date], .calendar-unavailable')) {
    const box = day.getBoundingClientRect();
    const clearance = parseFloat(getComputedStyle(day).scrollMarginTop);
    // At the scroll margin, a fraction of the preceding day can still be visible.
    if (box.bottom > clearance + 1 && box.top < window.innerHeight)
      return day.dataset.date ? { from, date: day.dataset.date, top: box.top } : null;
  }
  return null;
}

export function useCalendarNavigation({
  calendarRef,
  today,
  anchorDate,
  from,
  setFrom,
  weekStartsOn,
  onNavigate,
  phonePosition,
}: {
  calendarRef: RefObject<HTMLElement | null>;
  today: string;
  anchorDate?: string;
  from: string;
  setFrom: (date: string) => boolean;
  weekStartsOn: WeekStartsOn;
  onNavigate?: () => void;
  phonePosition?: RefObject<PhoneCalendarPosition | null>;
}) {
  const navigationRef = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<{ anchor: string; action: NavigationAction } | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [visibleWeek, setVisibleWeek] = useState(from);
  const opening = useRef(true);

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
      // Until the toolbar sticks, the first week can start well below its sticky offset.
      // Use the same visible edge to keep the adjacent inspector inside the viewport.
      const top = Math.max(edge + 8, weeks[0]!.getBoundingClientRect().top);
      calendar.style.setProperty('--calendar-inspector-top', top + 'px');
      setVisibleWeek(weeks[active].dataset.weekStart!);
    };
    let toolbarHeight = navigation.offsetHeight;
    const measure = () => {
      const height = navigation.offsetHeight;
      // Enlarged text can wrap the toolbar over a previously visible day label.
      // Only realign a day that the extra row would cover, leaving normal scrolling alone.
      const topDay =
        height > toolbarHeight && window.matchMedia(workspaceMobileQuery).matches
          ? Array.from(calendar.querySelectorAll<HTMLElement>('[data-date]')).find((day) => {
              const gap =
                day.getBoundingClientRect().top - parseFloat(getComputedStyle(day).scrollMarginTop);
              return gap >= -1 && gap < height - toolbarHeight;
            })
          : undefined;
      toolbarHeight = height;
      calendar.style.setProperty('--calendar-sticky-height', height + 'px');
      weeks.forEach((week, index) => {
        week.style.setProperty('--week-heading-height', headings[index]!.offsetHeight + 'px');
      });
      topDay?.scrollIntoView({ block: 'start', behavior: 'instant' });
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
    observer.observe(calendar);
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

  useLayoutEffect(() => {
    const calendar = calendarRef.current;
    return () => {
      if (phonePosition && !opening.current)
        phonePosition.current = readPhoneCalendarPosition(calendar);
    };
  }, [calendarRef, phonePosition]);

  useLayoutEffect(() => {
    if (opening.current && !window.matchMedia(workspaceMobileQuery).matches)
      opening.current = false;
    const anchor = target?.anchor ?? (opening.current ? anchorDate : undefined);
    if (!anchor || startOfWeek(anchor, weekStartsOn) !== from) return;
    const saved = opening.current ? phonePosition?.current : null;
    const restored = saved?.from === from ? saved : null;
    const date = restored?.date ?? (target?.action === 'week' ? from : anchor);
    const calendar = calendarRef.current;
    const day =
      calendar?.querySelector<HTMLElement>('[data-date="' + date + '"]') ??
      calendar?.querySelector<HTMLElement>(
        '[data-week-start="' + from + '"] .calendar-unavailable',
      );
    if (!day) return;
    opening.current = false;
    if (target?.action === 'pick') {
      setSelectedDate(date);
      day.focus({ preventScroll: true });
    }
    if (restored)
      window.scrollBy({ top: day.getBoundingClientRect().top - restored.top, behavior: 'instant' });
    else day.scrollIntoView({ block: 'start', behavior: 'instant' });
    if (!restored) setVisibleWeek(from);
    setTarget(null);
  }, [anchorDate, calendarRef, from, phonePosition, target, weekStartsOn]);

  const navigate = (anchor: string, action: NavigationAction) => {
    if (setFrom(anchor)) {
      opening.current = false;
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
