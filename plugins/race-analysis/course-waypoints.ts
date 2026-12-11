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
    const eastMetersOf = ({ longitude: pointLongitude }: { longitude: number }) =>
      wrapDegrees(pointLongitude - longitude) * metersPerLongitude;
    const northMetersOf = ({ latitude: pointLatitude }: { latitude: number }) =>
      (pointLatitude - latitude) * metersPerDegree;
    let nearestPass: { offRoute: number; distanceMeters: number } | null = null;
    const endPass = () => {
      if (nearestPass) found.push({ name, distanceMeters: Math.round(nearestPass.distanceMeters) });
      nearestPass = null;
    };
    let ax = eastMetersOf(points[0]!),
      ay = northMetersOf(points[0]!);
    for (let i = 1; i < points.length; i++) {
      const bx = eastMetersOf(points[i]!),
        by = northMetersOf(points[i]!);
      const edgeStart = { x: ax, y: ay };
      ax = bx;
      ay = by;
      if (
        points[i - 1]!.segment !== points[i]!.segment ||
        Math.min(edgeStart.x, bx) > maxOffRouteMeters ||
        Math.max(edgeStart.x, bx) < -maxOffRouteMeters ||
        Math.min(edgeStart.y, by) > maxOffRouteMeters ||
        Math.max(edgeStart.y, by) < -maxOffRouteMeters
      ) {
        endPass();
        continue;
      }
      if (Math.hypot(edgeStart.x, edgeStart.y) > maxOffRouteMeters) endPass();
      const dx = bx - edgeStart.x,
        dy = by - edgeStart.y;
      const lengthSquared = dx * dx + dy * dy;
      const along =
        lengthSquared === 0
          ? 0
          : Math.min(1, Math.max(0, -(edgeStart.x * dx + edgeStart.y * dy) / lengthSquared));
      const offRoute = Math.hypot(edgeStart.x + along * dx, edgeStart.y + along * dy);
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
