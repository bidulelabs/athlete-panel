import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  eventSchema,
  healthRecordSchema,
  workoutSchema,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import { WorkspaceFrame } from '@athlete-panel/ui/workspace-frame';
import { todaysWorkoutsFact } from '../../plugins/calendar/todays-workouts-fact';
import { lastSyncFact } from '../../plugins/garmin/last-sync-fact';
import { lastNightFact } from '../../plugins/health/last-night-fact';
import { nextRaceFact } from '../../plugins/race-analysis/next-race-fact';
import { calendarId } from '../fixtures/calendar';

const workout = (index: number, durationSeconds: number | null) =>
  workoutSchema.parse({
    id: calendarId(300 + index),
    revision: 1,
    title: `Synthetic workout ${index}`,
    sport: 'running',
    schedule: { kind: 'independent', date: '2030-01-10' },
    ...(durationSeconds === null ? {} : { durationSeconds }),
  });

const restDay = workoutSchema.parse({
  id: calendarId(399),
  revision: 1,
  title: 'Rest',
  kind: 'rest',
  sport: null,
  durationSeconds: null,
  schedule: { kind: 'independent', date: '2030-01-10' },
});

const event = (index: number, date: string, kind: 'race' | 'goal'): TrainingEvent =>
  eventSchema.parse({
    id: calendarId(400 + index),
    revision: 1,
    kind,
    title: `Synthetic ${kind} ${index}`,
    date,
  });

const race = (index: number, date: string) => event(index, date, 'race');

describe('fact under Calendar', () => {
  it('names the only workout of the day with its duration', () => {
    expect(todaysWorkoutsFact([workout(1, 3600)])).toBe('Today: Synthetic workout 1, 1h');
  });

  it('counts several workouts and adds their durations', () => {
    expect(todaysWorkoutsFact([workout(1, 3600), workout(2, 1800)])).toBe(
      'Today: 2 workouts, 1h 30m',
    );
  });

  it('leaves the duration out when a workout has none', () => {
    expect(todaysWorkoutsFact([workout(1, 3600), workout(2, null)])).toBe('Today: 2 workouts');
    expect(todaysWorkoutsFact([workout(1, null)])).toBe('Today: Synthetic workout 1');
  });

  it('says nothing for an empty day or a rest day', () => {
    expect(todaysWorkoutsFact([])).toBeNull();
    expect(todaysWorkoutsFact([restDay])).toBeNull();
  });
});

describe('fact under Races', () => {
  const today = '2030-01-10';

  it('names the nearest race that has not passed with its countdown', () => {
    const events = [race(1, '2030-05-03'), race(2, '2029-12-01'), race(3, '2030-03-01')];
    expect(nextRaceFact(events, today)).toBe('Synthetic race 3: 7 weeks to go');
  });

  it('ignores goals that are not races', () => {
    expect(nextRaceFact([event(1, '2030-01-12', 'goal'), race(2, '2030-03-01')], today)).toBe(
      'Synthetic race 2: 7 weeks to go',
    );
    expect(nextRaceFact([event(1, '2030-01-12', 'goal')], today)).toBeNull();
  });

  it('counts days within two weeks and names race day', () => {
    expect(nextRaceFact([race(1, '2030-01-13')], today)).toBe('Synthetic race 1: 3 days to go');
    expect(nextRaceFact([race(1, today)], today)).toBe('Synthetic race 1: Race day');
  });

  it('says nothing without an upcoming race', () => {
    expect(nextRaceFact([], today)).toBeNull();
    expect(nextRaceFact([race(1, '2029-12-31')], today)).toBeNull();
  });
});

describe('fact under Health', () => {
  const sleep = (
    date: string,
    value: number | null,
    metric: 'sleepDurationSeconds' | 'sleepDeepSeconds' = 'sleepDurationSeconds',
  ) =>
    healthRecordSchema.parse({
      id: calendarId(500),
      revision: 1,
      provider: 'garmin',
      externalId: `synthetic:${date}`,
      localDate: date,
      metric,
      value,
      measuredAt: `${date}T07:00:00Z`,
    });

  it('gives last night when it was recorded', () => {
    expect(lastNightFact([sleep('2030-01-10', 26400)], '2030-01-10')).toBe('Last night 7h 20m');
  });

  it('names the watch once two of them recorded sleep, the usual one first', () => {
    const coros = (date: string, value: number) => ({
      ...sleep(date, value),
      provider: 'coros' as const,
    });
    const garmin = sleep('2030-01-10', 26400);
    const both = [coros('2030-01-10', 21600), garmin];
    expect(lastNightFact(both, '2030-01-10')).toBe('Last night 7h 20m (Garmin)');
    expect(lastNightFact([...both].reverse(), '2030-01-10')).toBe('Last night 7h 20m (Garmin)');
    expect(
      lastNightFact([sleep('2030-01-09', 26400), coros('2030-01-10', 21600)], '2030-01-10'),
    ).toBe('Last night 6h (COROS)');
  });

  it('says nothing for another night or an unrecorded one', () => {
    expect(lastNightFact([sleep('2030-01-09', 26400)], '2030-01-10')).toBeNull();
    expect(lastNightFact([sleep('2030-01-10', null)], '2030-01-10')).toBeNull();
    expect(lastNightFact([sleep('2030-01-10', 5400, 'sleepDeepSeconds')], '2030-01-10')).toBeNull();
    expect(lastNightFact([], '2030-01-10')).toBeNull();
  });
});

describe('fact under Garmin import', () => {
  it('names the last successful sync and says nothing before one', () => {
    expect(lastSyncFact(new Date().toISOString())).toMatch(/^Garmin synced today at \d\d:\d\d$/);
    expect(lastSyncFact(null)).toBeNull();
  });
});

describe('fact line in the navigation', () => {
  const pages = [
    { path: '/calendar', title: 'Calendar', pluginId: 'calendar' },
    { path: '/races', title: 'Races', pluginId: 'race-analysis' },
    { path: '/health', title: 'Health', pluginId: 'health' },
    { path: '/garmin', title: 'Garmin import', pluginId: 'garmin' },
    { path: '/garmin-extra', title: 'Garmin extra', pluginId: 'garmin' },
  ];
  const navigation = (renderFact?: (page: { pluginId?: string }) => string | null) =>
    renderToStaticMarkup(
      createElement(WorkspaceFrame, {
        pages,
        path: '/calendar',
        navigate: () => {},
        renderFact,
        children: null,
      }),
    );

  it('puts each fact under its own entry and describes the link with it', () => {
    const markup = navigation((page) => `Fact of ${page.pluginId}`);
    expect(markup).toContain(
      '<span id="nav-fact-calendar" class="nav-fact">Fact of calendar</span>',
    );
    expect(markup).toMatch(/href="\/calendar"[^>]*aria-describedby="nav-fact-calendar"/);
    expect(markup).toContain('id="nav-fact-health"');
    expect(markup).toMatch(/href="\/calendar"[^>]*aria-labelledby="nav-title-calendar"/);
    expect(markup).toContain('<span id="nav-title-calendar">Calendar</span>');
  });

  it('shows a plugin fact once, under its first entry', () => {
    expect(navigation(() => 'A fact').match(/id="nav-fact-garmin"/g)).toHaveLength(1);
  });

  it('adds no line when nothing contributes a fact', () => {
    expect(navigation()).not.toContain('nav-fact');
    expect(navigation(() => null)).not.toContain('nav-fact');
  });

  it('keeps the privacy line, theme switch and Sign out out of the footer until the account menu opens', () => {
    const markup = navigation();
    expect(markup).toContain('aria-label="Account menu, Athlete, Private instance"');
    expect(markup).not.toContain('Your server. Your data.');
    expect(markup).not.toContain('Sign out');
    expect(markup).not.toContain('Switch to');
  });

  it('keeps the proposals line visible and the description for assistive technology', () => {
    const markup = renderToStaticMarkup(
      createElement(WorkspaceFrame, {
        pages: [{ path: '/agent', title: 'Agent workspace', pluginId: 'agent-bridge' }],
        path: '/calendar',
        navigate: () => {},
        pendingProposals: 2,
        children: null,
      }),
    );
    expect(markup).toContain(
      '<span class="nav-fact" aria-hidden="true">2 proposals waiting</span>',
    );
    expect(markup).toContain('2 proposals waiting for review</span>');
  });

  it('drops every fact line while facts are hidden but keeps the waiting dot and its description', () => {
    const hiddenFacts = renderToStaticMarkup(
      createElement(WorkspaceFrame, {
        pages: [{ path: '/agent', title: 'Agent workspace', pluginId: 'agent-bridge' }, ...pages],
        path: '/calendar',
        navigate: () => {},
        pendingProposals: 2,
        showFacts: false,
        renderFact: (page) => `Fact of ${page.pluginId}`,
        children: null,
      }),
    );
    expect(hiddenFacts).not.toContain('nav-fact');
    expect(hiddenFacts).not.toContain('aria-hidden="true">2 proposals waiting');
    expect(hiddenFacts).toContain('class="nav-dot"');
    expect(hiddenFacts).toContain('2 proposals waiting for review</span>');
  });
});
