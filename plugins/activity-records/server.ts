import { operationContracts, type Activity } from '@athlete-panel/contracts';
import { readTransaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { setActivitySport } from './set-sport';

export default {
  operations: {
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
        const [row] = await tx<{ gpx: string; date: string; provider: Activity['provider'] }[]>`
          select gpx,data->>'localDate' as date,data->>'provider' as provider from activity_records.routes
          join activity_records.records on kind='activity' and id=activity_id and not deleted
          where activity_id=${id}`;
        assert(row, 'route_unavailable', 'This activity has no GPS route to download.', 404);
        return { filename: `${row.provider}-${row.date}.gpx`, gpx: row.gpx };
      });
    },
  },
} satisfies ServerPlugin;
