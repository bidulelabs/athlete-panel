'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, type PluginPageProps } from '@athlete-panel/ui';
import { courseWaypointsSchema, type CourseWaypoint } from '@athlete-panel/contracts';
import { distanceFieldText } from './race-plan-form';

export function CourseWaypointSuggestions({
  raceId,
  request,
  units,
  onPick,
}: {
  raceId: string;
  request: PluginPageProps['request'];
  units: string;
  onPick: (waypoint: CourseWaypoint) => void;
}) {
  const [waypoints, setWaypoints] = useState<CourseWaypoint[] | 'unreadable' | null>(null);
  const latestRequest = useRef(request);
  latestRequest.current = request;
  useEffect(() => {
    let current = true;
    latestRequest
      .current('race-analysis', 'course-waypoints', { raceId })
      .then(
        (result) => courseWaypointsSchema.parse(result).waypoints,
        () => 'unreadable' as const,
      )
      .then((read) => current && setWaypoints(read));
    return () => {
      current = false;
    };
  }, [raceId]);
  if (waypoints === 'unreadable')
    return <p className="race-hint">The waypoints of the course file could not be read.</p>;
  if (!waypoints?.length) return null;
  return (
    <fieldset className="race-dialog-group">
      <legend>From the course file</legend>
      <p className="race-hint">
        Waypoints within 200 m of the route. Pick one to fill the name and distance, then check them
        against the race guide.
      </p>
      <div className="race-waypoint-list">
        {waypoints.map((waypoint, index) => (
          <Button key={index} type="button" variant="outline" onClick={() => onPick(waypoint)}>
            {waypoint.name}
            <span className="race-waypoint-distance">
              {distanceFieldText(waypoint.distanceMeters, units)}{' '}
              {units === 'imperial' ? 'mi' : 'km'}
            </span>
          </Button>
        ))}
      </div>
    </fieldset>
  );
}
