import {
  checkImportForToken,
  submitImport,
  importStatusForToken,
} from '../../../../../../plugins/agent-bridge/race-import';
import {
  weeklyReviewForToken,
  fuelingForToken,
  coachingHistoryForToken,
  conditionsForToken,
  activityComparisonForToken,
  activityOptionsForToken,
  outcomeForToken,
  objectivesForToken,
  benchmarksForToken,
  strengthHistoryForToken,
} from '../../../../../../plugins/agent-bridge/public/server';
import { readHistory } from '../../../../../../plugins/agent-bridge/history';
import {
  libraryForToken,
  libraryDownloadForToken,
  raceMatchesForToken,
  raceHistoryForToken,
  pastRacesForToken,
  raceOverviewForToken,
  raceProposalsForToken,
  raceRecordingForToken,
  raceIntervalsForToken,
  raceSplitsForToken,
  raceComparisonForToken,
  comparisonOptionsForToken,
  contextForToken,
  grantForToken,
  preflightProposal,
  submitProposal,
} from '../../../../../../plugins/agent-bridge/service';
import { isDeployedPluginEnabled } from '../../../../../../packages/host/src/plugins';
import { contractJson, failure, json, readJson } from '../../../../../../packages/host/src/http';
import { readTransaction } from '../../../../../../packages/host/src/db';
import { assert } from '../../../../../../packages/host/src/errors';
import { checkSchema } from '../../../../../../packages/host/src/schema';
import { loginClient } from '../../../../../../packages/host/src/auth';
import { isPublicDemo } from '../../../../../../packages/host/src/public-demo';
import { consumeRequestBudget } from '../../../../../../packages/host/src/request-budget';
import { PUBLIC_DEMO_MUTATION_BUDGET } from '../../../../../../instance/public-demo';
import {
  startConnection,
  accessForToken,
  pollConnection,
  cancelConnection,
} from '../../../../../../plugins/agent-bridge/connections';
import {
  grantScopeSchema,
  isRaceMatchBatch,
  planningScope,
  planningWindowSchema,
} from '../../../../../../packages/contracts/src';
import { agentSourceInfoSchema } from '../../../../../../packages/contracts/src/agent-source-info';
import { readProposal } from '../../../../../../plugins/agent-bridge/proposal-upload';
import { requireFileAccess } from '../../../../../../plugins/agent-bridge/proposal-files';
import { runningApplicationVersion } from '../../application-version';

async function dispatch(request: Request, operation: string) {
  try {
    assert(
      isDeployedPluginEnabled('agent-bridge'),
      'plugin_disabled',
      'Agent access is disabled.',
      404,
    );
    const enrolling = operation === 'connect' && request.method === 'POST';
    await checkSchema();
    if (enrolling) {
      // Enrollment is public, but cannot grant access. Disallow cross-origin browser initiation.
      assert(
        !request.headers.has('origin'),
        'invalid_origin',
        'Start the connection from the local CLI.',
        403,
      );
      return json(await startConnection(await readJson(request), loginClient(request)));
    }
    const auth = request.headers.get('authorization');
    assert(
      auth && auth.startsWith('Bearer '),
      'unauthorized',
      'A scoped agent grant is required.',
      401,
    );
    const token = auth.slice(7);
    assert(
      /^[A-Za-z0-9_-]{43}$/.test(token),
      'unauthorized',
      'A valid agent credential is required.',
      401,
    );
    if (operation === 'access' && request.method === 'GET')
      return json(await accessForToken(token));
    if (operation === 'connect' && request.method === 'GET')
      return json(await pollConnection(token));
    if (operation === 'connect-cancel' && request.method === 'POST')
      return json(await cancelConnection(token));
    const history =
      request.method === 'POST' &&
      ['history-discover', 'history-summary', 'history-records', 'history-context'].includes(
        operation,
      );
    // Validate before spending the shared demo budget or reading the request body.
    if (
      isPublicDemo() &&
      (history ||
        [
          'source-info',
          'context',
          'weekly-review',
          'coaching-history',
          'race-overview',
          'race-recording',
          'race-intervals',
          'race-splits',
          'race-comparison',
          'race-comparison-options',
          'race-proposals',
          'race-import-check',
          'race-import',
          'race-import-status',
          'fueling-review',
          'effort-conditions',
          'activity-comparison',
          'activity-comparison-options',
          'training-outcome',
          'objectives',
          'benchmarks',
          'strength-history',
          'race-history',
          'past-races',
          'race-matches',
          'propose-check',
          'propose',
        ].includes(operation))
    ) {
      await grantForToken(token);
      await consumeRequestBudget(PUBLIC_DEMO_MUTATION_BUDGET, loginClient(request));
    }
    if (operation === 'source-info' && request.method === 'GET') {
      await readTransaction((tx) => grantForToken(token, tx));
      const build = runningApplicationVersion();
      return contractJson(
        agentSourceInfoSchema,
        build.kind === 'commit' ? build : { version: build.version, kind: build.kind },
      );
    }
    if (operation === 'file-library' && request.method === 'POST')
      return json(await libraryForToken(token, await readJson(request, 4096)));
    if (operation === 'file-download' && request.method === 'POST') {
      const file = await libraryDownloadForToken(token, await readJson(request, 4096));
      return new Response(new Uint8Array(file.bytes), {
        headers: {
          'Content-Type': file.type,
          'X-File-SHA256': file.digest,
          'Content-Disposition': 'attachment',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    if (operation === 'race-comparison' && request.method === 'POST')
      return json(await raceComparisonForToken(token, await readJson(request)));
    if (operation === 'race-comparison-options' && request.method === 'POST')
      return json(await comparisonOptionsForToken(token, await readJson(request)));
    if (operation === 'race-splits' && request.method === 'POST')
      return json(await raceSplitsForToken(token, await readJson(request)));
    if (operation === 'race-intervals' && request.method === 'POST')
      return json(await raceIntervalsForToken(token, await readJson(request)));
    if (operation === 'race-recording' && request.method === 'POST')
      return json(await raceRecordingForToken(token, await readJson(request)));
    if (operation === 'race-overview' && request.method === 'POST')
      return json(await raceOverviewForToken(token, await readJson(request)));
    if (operation === 'past-races' && request.method === 'POST')
      return json(await pastRacesForToken(token, await readJson(request)));
    if (operation === 'race-import-check' && request.method === 'POST')
      return json(await checkImportForToken(token, await readJson(request)));
    if (operation === 'race-import' && request.method === 'POST')
      return json(await submitImport(token, await readJson(request)));
    if (operation === 'race-import-status' && request.method === 'POST')
      return json(await importStatusForToken(token, await readJson(request)));
    if (operation === 'race-proposals' && request.method === 'POST')
      return json(await raceProposalsForToken(token, await readJson(request)));
    if (operation === 'fueling-review' && request.method === 'POST')
      return json(await fuelingForToken(token, await readJson(request, 4096)));
    if (operation === 'effort-conditions' && request.method === 'POST')
      return json(await conditionsForToken(token, await readJson(request)));
    if (operation === 'activity-comparison' && request.method === 'POST')
      return json(await activityComparisonForToken(token, await readJson(request)));
    if (operation === 'activity-comparison-options' && request.method === 'POST')
      return json(await activityOptionsForToken(token, await readJson(request)));
    if (operation === 'training-outcome' && request.method === 'POST')
      return json(await outcomeForToken(token, await readJson(request)));
    if (operation === 'objectives' && request.method === 'POST')
      return json(await objectivesForToken(token, await readJson(request)));
    if (operation === 'benchmarks' && request.method === 'POST')
      return json(await benchmarksForToken(token, await readJson(request)));
    if (operation === 'weekly-review' && request.method === 'POST')
      return json(await weeklyReviewForToken(token, await readJson(request, 4096)));
    if (operation === 'strength-history' && request.method === 'POST')
      return json(await strengthHistoryForToken(token, await readJson(request)));
    if (operation === 'race-history' && request.method === 'POST')
      return json(await raceHistoryForToken(token, await readJson(request)));
    if (history)
      return json(
        await readHistory(
          token,
          operation.slice(8) as 'discover' | 'summary' | 'records' | 'context',
          await readJson(request),
        ),
      );
    if (operation === 'race-matches' && request.method === 'GET') {
      const batch = new URL(request.url).searchParams.get('batch') ?? '1';
      assert(isRaceMatchBatch(batch), 'invalid_batch', 'Choose a positive race batch number.', 400);
      return json(await raceMatchesForToken(token, Number(batch)));
    }
    if (operation === 'coaching-history' && request.method === 'GET')
      return json(await coachingHistoryForToken(token));
    if (operation === 'context' && request.method === 'GET') {
      const params = new URL(request.url).searchParams;
      return json(
        await contextForToken(
          token,
          params.size ? planningWindowSchema.parse(Object.fromEntries(params)) : undefined,
        ),
      );
    }
    if ((operation === 'propose-check' || operation === 'propose') && request.method === 'POST') {
      const { body, uploads } = await readProposal(request, async () => {
        const grant = await grantForToken(token);
        requireFileAccess(planningScope(grantScopeSchema.parse(grant.scope)));
      });
      const run = operation === 'propose-check' ? preflightProposal : submitProposal;
      return json(await run(token, body, uploads));
    }
    return json(
      {
        error: {
          code: 'forbidden',
          message: 'Agent grants support context and proposal submission only.',
        },
      },
      403,
    );
  } catch (e) {
    return failure(e);
  }
}
export async function GET(
  request: Request,
  { params }: { params: Promise<{ operation: string }> },
) {
  return dispatch(request, (await params).operation);
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ operation: string }> },
) {
  return dispatch(request, (await params).operation);
}
