import type {
  RacePlan,
  RaceAnalysis,
  TrackAnalysis,
  TrainingEvent,
  WorkspaceState,
} from '@athlete-panel/contracts';
import {
  Button,
  calendarAddressForDate,
  dateLabel,
  distance,
  duration,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  ArrowRight,
  Backpack,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Flag,
  Map,
  Mountain,
  Route,
  Target,
  Timer,
  Utensils,
} from 'lucide-react';
import { useId, type CSSProperties } from 'react';
import { useMarkerLanes } from '../training/public/client';
import { activePlan, daysFrom } from '../training/public/shared';
import {
  stationArrivals,
  adjustedEstimate,
  type StopArrival,
  type RaceDayTiming,
} from './race-day';
import { clockTime, finishTime, elevationLabel, effortAndWeatherText } from './presentation';
import { nutritionIsWritten, strategyNeedsReview } from './race-plan-form';
import type { RaceDestination } from './race-tabs';
import { useRaceAnalysis } from './use-analysis';

function raceWeekLink(data: WorkspaceState, date: string) {
  const plan = activePlan(data.plans, date);
  if (!plan?.startDate) return null;
  const week = Math.floor(daysFrom(plan.startDate, date) / 7) + 1;
  if (week > Math.ceil(3660 / 7)) return null;
  const covered =
    data.workouts.some(
      (w) =>
        w.schedule.kind === 'plan' &&
        w.schedule.planId === plan.id &&
        Math.ceil(w.schedule.day / 7) >= week,
    ) || data.periods.some((p) => p.startDate <= date && date <= p.endDate);
  return covered
    ? { title: plan.title, week, href: `/plans?focus=${plan.id}&week=${week}&tab=week` }
    : null;
}

export function RaceWeek({ data, date }: { data: WorkspaceState; date: string }) {
  const link = raceWeekLink(data, date);
  return link ? (
    <a href={link.href}>
      <CalendarDays size={14} />
      Open plan · {link.title} · Week {link.week} ↗
    </a>
  ) : (
    <a href={calendarAddressForDate(date)}>
      <CalendarDays size={14} />
      Open calendar week ↗
    </a>
  );
}
function timing(value: RaceAnalysis, plan?: RacePlan) {
  return stationArrivals(
    adjustedEstimate(value.estimate, plan ?? { weatherPercent: 0, effortPercent: 0 }),
    value.sections,
    plan ?? { stations: [], startTime: null, finishCutoff: null },
  );
}
export function arrivalText(stop: StopArrival) {
  return stop.timeOfDay
    ? clockTime(stop.timeOfDay.seconds)
    : stop.fromStart
      ? finishTime(stop.fromStart.seconds)
      : '—';
}
export function PlanRace({ race, data, request }: { race: TrainingEvent } & PluginPageProps) {
  const { value } = useRaceAnalysis(race.id, request);
  const plan = data.racePlans.find((p) => p.eventId === race.id);
  const day = value && race.raceType !== 'road' ? timing(value, plan) : null;
  return (
    <a className="plan-race" href={`/races?race=${race.id}&tab=overview`}>
      <Flag size={16} />
      <strong>{race.title}</strong>
      <span>{dateLabel(race.date)}</span>
      {day?.finish.fromStart && <span>Est. finish {arrivalText(day.finish)}</span>}
      <ArrowRight size={16} />
    </a>
  );
}

function elevationPaths(track: TrackAnalysis) {
  const heights = track.points.flatMap((point) => point.elevationMeters ?? []);
  if (!heights.length || !track.distanceMeters) return null;
  const low = Math.floor(Math.min(...heights) / 50) * 50;
  const high = Math.max(low + 50, Math.ceil(Math.max(...heights) / 50) * 50);
  let profile = '',
    fill = '',
    lastX: number | null = null;
  for (const [index, p] of track.points.entries()) {
    if (
      lastX !== null &&
      (p.elevationMeters === null || p.segment !== track.points[index - 1]?.segment)
    ) {
      fill += `L${lastX} 100Z`;
      lastX = null;
    }
    if (p.elevationMeters === null) continue;
    const x = Number(((p.distanceMeters * 1000) / track.distanceMeters).toFixed(2));
    const y = (100 * (high - p.elevationMeters)) / (high - low);
    const xy = `${x} ${y.toFixed(2)}`;
    profile += (lastX === null ? 'M' : 'L') + xy;
    fill += (lastX === null ? `M${x} 100` : '') + 'L' + xy;
    lastX = x;
  }
  if (lastX !== null) fill += `L${lastX} 100Z`;
  return { low, high, profile, fill };
}

export function RaceProfile({
  track,
  units,
  day,
  onStation,
}: {
  track: TrackAnalysis;
  units: string;
  day?: RaceDayTiming;
  onStation?: (meters: number) => void;
}) {
  const id = useId();
  const drawing = elevationPaths(track);
  const stations = day?.stations.filter((s) => !s.beyondCourse) ?? [];
  const { ref, lanes, marks } = useMarkerLanes(
    stations.map((s) => (100 * s.station.distanceMeters) / track.distanceMeters),
  );
  const visiblePins = Math.min(3, lanes);
  if (!drawing) return <p className="race-hint">No elevation data in this course.</p>;
  const { low, high, profile, fill } = drawing;
  return (
    <div
      ref={ref}
      className="season-profile"
      style={{ marginTop: visiblePins ? visiblePins * 46 + 12 : 24 }}
    >
      {[0, 1, 2, 3, 4].map((tick) => (
        <span className="profile-tick" key={tick} style={{ bottom: `${tick * 25}%` }}>
          {elevationLabel(low + ((high - low) * tick) / 4, units)}
        </span>
      ))}
      <svg
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Elevation over ${distance(track.distanceMeters, units)}`}
      >
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="var(--accent)" stopOpacity=".5" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity=".05" />
          </linearGradient>
        </defs>
        <path d={fill} fill={`url(#${id})`} />
        <path
          d={profile}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {marks
        .filter((m) => m.row < 3)
        .map(({ index, left, row }) => {
          const { station } = stations[index]!;
          return (
            <Button
              key={station.id}
              variant="unstyled"
              className="profile-pin"
              title={station.name}
              aria-label={`Locate ${station.name} on course`}
              style={{ left: `${left}%`, '--pin-offset': `${row * 46}px` } as CSSProperties}
              onClick={() => onStation?.(station.distanceMeters)}
            >
              <span>{index + 1}</span>
            </Button>
          );
        })}
      <div>
        {[0, 1, 2, 3, 4].map((tick) => (
          <span key={tick}>{tick ? distance((track.distanceMeters * tick) / 4, units) : '0'}</span>
        ))}
      </div>
    </div>
  );
}

export function Stops({
  day,
  plan,
  units,
  onStation,
  onDay,
  selected,
}: {
  day: RaceDayTiming;
  plan?: RacePlan;
  units: string;
  onStation: (meters: number) => void;
  onDay: () => void;
  selected?: number;
}) {
  return (
    <section className="season-stops">
      <header className="season-line">
        <h2>Aid stations</h2>
        <Button variant="ghost" onClick={onDay}>
          Race day <ArrowRight size={14} />
        </Button>
      </header>
      {day.stations.length ? (
        <>
          <div className="stop-line">
            <span>Station</span>
            <span>Distance</span>
            <span>{plan?.startTime ? 'Arrival' : 'Elapsed'}</span>
            <span>Stop</span>
          </div>
          {day.stations.map(({ station, beyondCourse, ...arrival }, i) => (
            <Button
              variant="unstyled"
              key={station.id}
              className="stop-line"
              aria-pressed={
                selected === undefined ? undefined : selected === station.distanceMeters
              }
              onClick={() => (beyondCourse ? onDay() : onStation(station.distanceMeters))}
            >
              <strong>
                <b>{i + 1}</b>
                {station.name}
              </strong>
              <span>{distance(station.distanceMeters, units)}</span>
              <strong>{beyondCourse ? 'Off course' : arrivalText(arrival)}</strong>
              <span>{duration(station.stopSeconds)}</span>
            </Button>
          ))}
        </>
      ) : (
        <Button variant="link" onClick={onDay}>
          Plan aid stations and stops
        </Button>
      )}
      {day.finish.distanceMeters !== null && (
        <div className="stop-line">
          <strong>
            <Flag size={14} /> Finish
          </strong>
          <span>{distance(day.finish.distanceMeters, units)}</span>
          <strong>{arrivalText(day.finish)}</strong>
          <span>—</span>
        </div>
      )}
      <p className="race-hint">
        {[
          plan?.startTime && `${plan.startTime} start`,
          `${duration(day.plannedStopSeconds)} at stations`,
          day.finish.cutoffSeconds !== null && `${clockTime(day.finish.cutoffSeconds)} cutoff`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </section>
  );
}

export function RaceOverview({
  value,
  plan,
  units,
  onOpen,
  onGear,
  onCourse,
}: {
  value: RaceAnalysis;
  plan?: RacePlan;
  units: string;
  onOpen: (destination: RaceDestination) => void;
  onGear: () => void;
  onCourse: (meters: number) => void;
}) {
  const track = value.course?.analysis;
  const day = timing(value, plan);
  return (
    <div className="race-home">
      {plan && strategyNeedsReview(plan, value.course?.id ?? null) && (
        <p className="race-data-notice">
          The course or target has changed. Check the saved plan in Preparation.
        </p>
      )}
      {track ? (
        <>
          <dl className="season-stats">
            <div>
              <dt>
                <Route />
                Distance
              </dt>
              <dd>{distance(track.distanceMeters, units)}</dd>
            </div>
            <div>
              <dt>
                <Mountain />
                Elevation gain
              </dt>
              <dd>{elevationLabel(track.ascentMeters, units)}</dd>
            </div>
            <div>
              <dt>
                <Timer />
                Est. moving time
              </dt>
              <dd>{day.movingSeconds === null ? '—' : finishTime(day.movingSeconds)}</dd>
            </div>
            <div>
              <dt>
                <Flag />
                Est. finish
              </dt>
              <dd>
                {arrivalText(day.finish)}
                {day.finish.timeOfDay && <small>{finishTime(day.finish.fromStart?.seconds)}</small>}
              </dd>
            </div>
          </dl>
          {day.movingSeconds === null ? (
            <p className="race-hint">
              {value.estimateReasons[0]}{' '}
              <Button variant="link" onClick={() => onOpen('course')}>
                Review past efforts
              </Button>
            </p>
          ) : (
            <p className="race-hint">Finish includes planned stops. {effortAndWeatherText(plan)}</p>
          )}
          <header className="season-line">
            <h2>Elevation profile</h2>
            <Button variant="ghost" onClick={() => onCourse(0)}>
              <Map size={15} />
              View map ↗
            </Button>
          </header>
          <RaceProfile track={track} day={day} units={units} onStation={onCourse} />
        </>
      ) : (
        <section className="season-line race-no-course">
          <div>
            <h2>Explore the course</h2>
            <p>Add a GPX file to see the route, climbing and elevation profile.</p>
          </div>
          <Button variant="outline" onClick={() => onOpen('course')}>
            Open Course <ArrowRight size={14} />
          </Button>
        </section>
      )}
      <div className="season-split">
        <Stops
          day={day}
          units={units}
          plan={plan}
          onStation={(m) => (track ? onCourse(m) : onOpen('race-day'))}
          onDay={() => onOpen('race-day')}
        />
        <PreparationLinks plan={plan} onOpen={onOpen} onGear={onGear} />
      </div>
    </div>
  );
}

function PreparationLinks({
  plan,
  onOpen,
  onGear,
}: {
  plan?: RacePlan;
  onOpen: (destination: RaceDestination) => void;
  onGear: () => void;
}) {
  const gear = plan?.gear ?? [];
  const items = [
    { label: 'Target', text: plan?.target || 'Set a goal', icon: Target, to: 'preparation' },
    {
      label: 'Briefing',
      text: plan?.briefing ? 'Written' : 'Add a briefing',
      icon: ClipboardList,
      to: 'preparation',
    },
    {
      label: 'Nutrition',
      text: plan && nutritionIsWritten(plan.nutrition) ? 'Plan saved' : 'Plan nutrition',
      icon: Utensils,
      to: 'nutrition',
    },
    {
      label: 'Gear',
      text: gear.length
        ? `${gear.filter((i) => i.packed).length} of ${gear.length} packed`
        : 'Add gear',
      icon: Backpack,
      to: 'race-day',
    },
  ] as const;
  return (
    <section>
      <header className="season-line">
        <h2>Preparation</h2>
        <Button variant="ghost" onClick={() => onOpen('preparation')}>
          Edit plan <ArrowRight size={14} />
        </Button>
      </header>
      {items.map(({ label, text, icon: Icon, to }) => (
        <Button
          variant="unstyled"
          key={label}
          className="prep-link"
          onClick={to === 'race-day' ? onGear : () => onOpen(to)}
        >
          <Icon size={16} />
          <span>
            <strong>{label}</strong>
            <small>{text}</small>
          </span>
          <ChevronRight size={16} />
        </Button>
      ))}
    </section>
  );
}
