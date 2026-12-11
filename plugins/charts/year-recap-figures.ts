import type { ChartsYearRecap } from '@athlete-panel/contracts';
import { addDays, dateLabel, startOfWeek } from '@athlete-panel/ui';

const everestMeters = 8849;

export function yearRecapPeriod(today: string) {
  const year = Number(today.slice(0, 4));
  const month = today.slice(5, 7);
  if (month === '12') return { year, lastDay: today };
  if (month === '01') return { year: year - 1, lastDay: `${year - 1}-12-31` };
  return null;
}

export function everestScale(elevationMeters: number | null) {
  const ratio = (elevationMeters ?? 0) / everestMeters;
  if (ratio >= 1) return `${ratio.toFixed(1)} times Everest in climbing`;
  const percent = Math.floor(ratio * 100);
  return percent ? `${percent}% of Everest in climbing` : null;
}

export function changeSincePreviousYear(current: number | null, previous: number | null) {
  if (current === null || !previous) return null;
  const percent = Math.round(((current - previous) / previous) * 100);
  return {
    direction: percent > 0 ? 'up' : percent < 0 ? 'down' : 'same',
    percent: Math.abs(percent),
  } as const;
}

export function raceTime(seconds: number) {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const clock = (value: number) => String(value).padStart(2, '0');
  return hours
    ? `${hours}:${clock(minutes)}:${clock(whole % 60)}`
    : `${minutes}:${clock(whole % 60)}`;
}

export function busiestDay(days: ChartsYearRecap['days']) {
  let busiest: ChartsYearRecap['days'][number] | null = null;
  for (const day of days) if (day.durationSeconds > (busiest?.durationSeconds ?? 0)) busiest = day;
  return busiest;
}

export function distanceParts(meters: number, units?: string) {
  const imperial = units === 'imperial';
  return {
    value: Math.round(meters / (imperial ? 1609.344 : 1000)).toLocaleString('en-GB'),
    unit: imperial ? 'mi' : 'km',
  };
}

export function climbParts(meters: number, units?: string) {
  const imperial = units === 'imperial';
  return {
    value: Math.round(meters * (imperial ? 3.28084 : 1)).toLocaleString('en-GB'),
    unit: imperial ? 'ft' : 'm',
  };
}

export function heatmapCells(year: number, lastDay: string, days: ChartsYearRecap['days']) {
  const firstColumnStart = startOfWeek(`${year}-01-01`, 1);
  const position = (date: string) => {
    const offset = (Date.parse(date) - Date.parse(firstColumnStart)) / 86400000;
    return { column: Math.floor(offset / 7), row: offset % 7 };
  };
  const dayByDate = new Map(days.map((day) => [day.date, day]));
  const cells = [];
  for (let date = `${year}-01-01`; date <= lastDay; date = addDays(date, 1)) {
    const day = dayByDate.get(date);
    cells.push({
      date,
      ...position(date),
      durationSeconds: day?.durationSeconds ?? 0,
      level: day?.level ?? 0,
    });
  }
  const months = Array.from({ length: Number(lastDay.slice(5, 7)) }, (_, index) => {
    const firstOfMonth = `${year}-${String(index + 1).padStart(2, '0')}-01`;
    return {
      label: dateLabel(firstOfMonth, { month: 'short' }),
      column: position(firstOfMonth).column,
    };
  });
  return { cells, months, columns: position(lastDay).column + 1 };
}
