import { courseWaypointLimit, type CourseWaypoint } from '@athlete-panel/contracts';
import { earthRadiusMeters, groundDistance } from './geometry';
import type { ParsedTrack } from './parse';

const maxOffRouteMeters = 200;
const maxOffRouteRadians = maxOffRouteMeters / earthRadiusMeters;
const maxSideOffset = Math.sin(maxOffRouteRadians);
const shortestEdgeRadians = 1e-12;

type Vector = readonly [number, number, number];
type Edge = {
  start: Vector;
  end: Vector;
  middle: Vector;
  minMiddleDot: number;
  circleNormal: Vector | null;
  arcRadians: number;
  startDistanceMeters: number;
  endDistanceMeters: number;
};

const toVector = ({ latitude, longitude }: { latitude: number; longitude: number }): Vector => {
  const radian = Math.PI / 180;
  return [
    Math.cos(latitude * radian) * Math.cos(longitude * radian),
    Math.cos(latitude * radian) * Math.sin(longitude * radian),
    Math.sin(latitude * radian),
  ];
};
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const radiansBetween = (a: Vector, b: Vector) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b));

const middleOf = (a: Vector, b: Vector): Vector => {
  const length = Math.hypot(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
  return [(a[0] + b[0]) / length, (a[1] + b[1]) / length, (a[2] + b[2]) / length];
};

function edgesOf(points: ParsedTrack['points']): (Edge | null)[] {
  let distanceMeters = 0;
  return points.slice(1).map((to, index) => {
    const from = points[index]!;
    if (from.segment !== to.segment) return null;
    const start = toVector(from),
      end = toVector(to);
    const [x, y, z] = cross(start, end);
    const normalLength = Math.hypot(x, y, z);
    const arcRadians = radiansBetween(start, end);
    const reachRadians = arcRadians / 2 + maxOffRouteRadians;
    const hasReachBound = reachRadians < Math.PI / 2;
    const startDistanceMeters = distanceMeters;
    distanceMeters += groundDistance(from, to);
    return {
      start,
      end,
      middle: hasReachBound ? middleOf(start, end) : start,
      minMiddleDot: hasReachBound ? Math.cos(reachRadians) : -Infinity,
      circleNormal:
        normalLength < shortestEdgeRadians
          ? null
          : [x / normalLength, y / normalLength, z / normalLength],
      arcRadians,
      startDistanceMeters,
      endDistanceMeters: distanceMeters,
    };
  });
}

function measureNearestEnd(edge: Edge, waypoint: Vector, startOffRoute: number) {
  const endOffRoute = radiansBetween(waypoint, edge.end) * earthRadiusMeters;
  return startOffRoute <= endOffRoute
    ? { startOffRoute, offRoute: startOffRoute, along: 0 }
    : { startOffRoute, offRoute: endOffRoute, along: 1 };
}

function measureEdge(edge: Edge, waypoint: Vector) {
  if (dot(waypoint, edge.middle) < edge.minMiddleDot) return null;
  const { circleNormal } = edge;
  if (!circleNormal)
    return measureNearestEnd(
      edge,
      waypoint,
      radiansBetween(waypoint, edge.start) * earthRadiusMeters,
    );
  const sideOffset = dot(waypoint, circleNormal);
  if (Math.abs(sideOffset) > maxSideOffset) return null;
  const startOffRoute = radiansBetween(waypoint, edge.start) * earthRadiusMeters;
  const foot: Vector = [
    waypoint[0] - sideOffset * circleNormal[0],
    waypoint[1] - sideOffset * circleNormal[1],
    waypoint[2] - sideOffset * circleNormal[2],
  ];
  const radiansFromStart = Math.atan2(
    dot(cross(edge.start, foot), circleNormal),
    dot(edge.start, foot),
  );
  if (radiansFromStart < 0 || radiansFromStart > edge.arcRadians)
    return measureNearestEnd(edge, waypoint, startOffRoute);
  return {
    startOffRoute,
    offRoute: Math.asin(Math.abs(sideOffset)) * earthRadiusMeters,
    along: radiansFromStart / edge.arcRadians,
  };
}

export function waypointsOnRoute({ points, waypoints }: ParsedTrack): CourseWaypoint[] {
  const edges = edgesOf(points);
  const found: CourseWaypoint[] = [];
  for (const { name, latitude, longitude } of waypoints) {
    const waypointVector = toVector({ latitude, longitude });
    let nearestPass: { offRoute: number; distanceMeters: number } | null = null;
    const endPass = () => {
      if (nearestPass) found.push({ name, distanceMeters: Math.round(nearestPass.distanceMeters) });
      nearestPass = null;
    };
    for (const edge of edges) {
      const measure = edge && measureEdge(edge, waypointVector);
      if (!edge || !measure) {
        endPass();
        continue;
      }
      if (measure.startOffRoute > maxOffRouteMeters) endPass();
      if (measure.offRoute > maxOffRouteMeters) {
        endPass();
        continue;
      }
      if (!nearestPass || measure.offRoute < nearestPass.offRoute)
        nearestPass = {
          offRoute: measure.offRoute,
          distanceMeters:
            edge.startDistanceMeters +
            measure.along * (edge.endDistanceMeters - edge.startDistanceMeters),
        };
    }
    endPass();
  }
  return found
    .sort((a, b) => a.distanceMeters - b.distanceMeters || a.name.localeCompare(b.name))
    .slice(0, courseWaypointLimit);
}
