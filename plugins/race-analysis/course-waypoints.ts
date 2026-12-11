import { courseWaypointLimit, type CourseWaypoint } from '@athlete-panel/contracts';
import { groundDistance } from './geometry';
import type { ParsedTrack } from './parse';

const maxOffRouteMeters = 200;
const metersPerDegree = 111195;

export function waypointsOnRoute({ points, waypoints }: ParsedTrack): CourseWaypoint[] {
  const distanceAtPoint: number[] = [0];
  for (let i = 1; i < points.length; i++)
    distanceAtPoint.push(
      distanceAtPoint[i - 1]! +
        (points[i - 1]!.segment === points[i]!.segment
          ? groundDistance(points[i - 1]!, points[i]!)
          : 0),
    );
  const found: CourseWaypoint[] = [];
  for (const { name, latitude, longitude } of waypoints) {
    const metersPerLongitude =
      metersPerDegree * Math.max(0.01, Math.cos((latitude * Math.PI) / 180));
    const latitudeMargin = maxOffRouteMeters / metersPerDegree,
      longitudeMargin = maxOffRouteMeters / metersPerLongitude;
    let nearestPass: { offRoute: number; distanceMeters: number } | null = null;
    const endPass = () => {
      if (nearestPass) found.push({ name, distanceMeters: Math.round(nearestPass.distanceMeters) });
      nearestPass = null;
    };
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!,
        b = points[i]!;
      if (
        a.segment !== b.segment ||
        Math.min(a.latitude, b.latitude) > latitude + latitudeMargin ||
        Math.max(a.latitude, b.latitude) < latitude - latitudeMargin ||
        Math.min(a.longitude, b.longitude) > longitude + longitudeMargin ||
        Math.max(a.longitude, b.longitude) < longitude - longitudeMargin
      ) {
        endPass();
        continue;
      }
      const ax = (a.longitude - longitude) * metersPerLongitude,
        ay = (a.latitude - latitude) * metersPerDegree;
      const dx = (b.longitude - a.longitude) * metersPerLongitude,
        dy = (b.latitude - a.latitude) * metersPerDegree;
      const lengthSquared = dx * dx + dy * dy;
      const along =
        lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSquared));
      const offRoute = Math.hypot(ax + along * dx, ay + along * dy);
      if (offRoute > maxOffRouteMeters) {
        endPass();
        continue;
      }
      if (!nearestPass || offRoute < nearestPass.offRoute)
        nearestPass = {
          offRoute,
          distanceMeters:
            distanceAtPoint[i - 1]! + along * (distanceAtPoint[i]! - distanceAtPoint[i - 1]!),
        };
    }
    endPass();
  }
  return found
    .sort((a, b) => a.distanceMeters - b.distanceMeters || a.name.localeCompare(b.name))
    .slice(0, courseWaypointLimit);
}
