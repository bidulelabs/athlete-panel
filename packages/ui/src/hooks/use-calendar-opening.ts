'use client';

import { useEffect, useState } from 'react';
import { idSchema } from '@athlete-panel/contracts';
import { calendarDateFromSearch } from '../calendar-dates';

export interface CalendarReview {
  date?: string;
  workoutId: string | null;
}

export function calendarReviewFromSearch(search: string): CalendarReview {
  const workout = new URLSearchParams(search).get('workout');
  return {
    date: calendarDateFromSearch(search),
    workoutId: idSchema.safeParse(workout).data ?? null,
  };
}

/** The standalone reader must load the live document. Carry its place for that load only. */
export function reopenLiveCalendar(review: CalendarReview) {
  const params = new URLSearchParams();
  if (review.date) params.set('date', review.date);
  if (review.workoutId) params.set('workout', review.workoutId);
  history.replaceState(
    { ...history.state, savedCalendarReview: params.toString() },
    '',
    '/calendar' + location.search + location.hash,
  );
  location.reload();
}

export function useCalendarOpening() {
  const [opening] = useState(() => {
    if (typeof window === 'undefined') return calendarReviewFromSearch('');
    const saved: unknown = history.state?.savedCalendarReview;
    return calendarReviewFromSearch(typeof saved === 'string' ? saved : location.search);
  });
  useEffect(() => {
    if (history.state?.savedCalendarReview === undefined) return;
    const state = { ...history.state };
    delete state.savedCalendarReview;
    history.replaceState(state, '');
  }, []);
  return opening;
}
