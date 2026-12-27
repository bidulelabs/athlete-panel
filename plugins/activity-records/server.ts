import { ownerConditions, saveConditions } from './effort-conditions';
import { operationContracts } from '@athlete-panel/contracts';
import { ownerActivityComparison } from './activity-attempts';
import { conditionContrast, activityComparisonOptions } from './activity-comparison';
import { readSnapshot, readTransaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { readActivityRoute } from './imported-activities';
import { saveRide, resolveRide, rideCardio, rideMatches } from './trainer';
import { activityTrack } from './activity-track';
import { rideSources, changeRideSources, rideLinkNotices, dismissRideLink } from './ride-sources';
import { setActivitySport } from './set-sport';

export default {
  operations: {
    'condition-contrast': (body, ctx) => {
      assert(ctx.actor === 'owner', 'forbidden', 'Owner only.', 403);
      return readSnapshot((tx) => conditionContrast(tx, body));
    },
    'effort-conditions': ownerConditions,
    'save-conditions': saveConditions,
    'ride-link-notices': rideLinkNotices,
    'dismiss-ride-link': dismissRideLink,
    'ride-sources': rideSources,
    'change-ride-sources': changeRideSources,
    'save-ride': saveRide,
    'ride-matches': rideMatches,
    'resolve-ride': resolveRide,
    'ride-cardio': rideCardio,
    'activity-track': activityTrack,
    'activity-comparison-options': (body, ctx) => {
      assert(ctx.actor === 'owner', 'forbidden', 'Owner only.', 403);
      return readSnapshot((tx) => activityComparisonOptions(tx, body, null));
    },
    'activity-comparison': (body, ctx) => {
      assert(ctx.actor === 'owner', 'forbidden', 'Owner only.', 403);
      return readSnapshot((tx) => ownerActivityComparison(tx, body));
    },
    'set-sport': async (body, context) => {
      assert(
        context.actor === 'owner',
        'forbidden',
        'Only the owner can correct an activity sport.',
        403,
      );
      return setActivitySport(body);
    },
    'download-gpx': async (body, context) => {
      assert(context.actor === 'owner', 'forbidden', 'Only the owner can download a route.', 403);
      const { id } = operationContracts['activity-records']['download-gpx'].input.parse(body);
      return readTransaction(async (tx) => {
        const route = await readActivityRoute(tx, id);
        assert(route?.gpx, 'route_unavailable', 'This activity has no GPS route to download.', 404);
        return {
          filename: `${route.activity.provider}-${route.activity.localDate}.gpx`,
          gpx: route.gpx,
        };
      });
    },
  },
} satisfies ServerPlugin;
