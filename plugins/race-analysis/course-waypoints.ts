import { courseWaypointLimit, type CourseWaypoint } from '@athlete-panel/contracts';
import { groundDistance } from './geometry';
import type { ParsedTrack } from './parse';

const maxOffRouteMeters = 200;
const metersPerDegree = 111195;
const wrapDegrees = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;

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
    const fullTurnMeters = 360 * metersPerLongitude;
    const eastMetersOf = ({ longitude: pointLongitude }: { longitude: number }) =>
      wrapDegrees(pointLongitude - longitude) * metersPerLongitude;
    const northMetersOf = ({ latitude: pointLatitude }: { latitude: number }) =>
      (pointLatitude - latitude) * metersPerDegree;
    let nearestPass: { offRoute: number; distanceMeters: number } | null = null;
    const endPass = () => {
      if (nearestPass) found.push({ name, distanceMeters: Math.round(nearestPass.distanceMeters) });
      nearestPass = null;
    };
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1]!,
        to = points[i]!;
      const unwrappedStartX = eastMetersOf(from),
        startY = northMetersOf(from);
      const unwrappedEndX =
          unwrappedStartX + wrapDegrees(to.longitude - from.longitude) * metersPerLongitude,
        endY = northMetersOf(to);
      const nearestTurnMeters =
        Math.round((unwrappedStartX + unwrappedEndX) / 2 / fullTurnMeters) * fullTurnMeters;
      const startX = unwrappedStartX - nearestTurnMeters,
        endX = unwrappedEndX - nearestTurnMeters;
      if (
        from.segment !== to.segment ||
        Math.min(startX, endX) > maxOffRouteMeters ||
        Math.max(startX, endX) < -maxOffRouteMeters ||
        Math.min(startY, endY) > maxOffRouteMeters ||
        Math.max(startY, endY) < -maxOffRouteMeters
      ) {
        endPass();
        continue;
      }
      if (Math.hypot(startX, startY) > maxOffRouteMeters) endPass();
      const dx = endX - startX,
        dy = endY - startY;
      const lengthSquared = dx * dx + dy * dy;
      const along =
        lengthSquared === 0
          ? 0
          : Math.min(1, Math.max(0, -(startX * dx + startY * dy) / lengthSquared));
      const offRoute = Math.hypot(startX + along * dx, startY + along * dy);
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
