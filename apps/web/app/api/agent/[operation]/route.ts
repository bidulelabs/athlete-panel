import { checkOperation, discoverForToken } from '../../../../../../plugins/agent-bridge/discovery';
import { agentHandlers } from '../../../../../../plugins/agent-bridge/operation-handlers';
import {
  agentOperations,
  isAgentOperation,
} from '../../../../../../packages/contracts/src/agent-operations';
import { agentSchemas } from '../../../../../../packages/contracts/src/agent-schemas';
import {
  AGENT_PROTOCOL,
  AGENT_PROTOCOL_HEADER,
} from '../../../../../../packages/contracts/src/agent-roles';

import { coachingHistoryForToken } from '../../../../../../plugins/agent-bridge/public/server';
import { readHistory } from '../../../../../../plugins/agent-bridge/history';
import {
  libraryDownloadForToken,
  raceMatchesForToken,
  contextForToken,
  checkUploadAccess,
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
import { isRaceMatchBatch, planningWindowSchema } from '../../../../../../packages/contracts/src';
import { agentSourceInfoSchema } from '../../../../../../packages/contracts/src/agent-source-info';
import { readProposal } from '../../../../../../plugins/agent-bridge/proposal-upload';
import { runningApplicationVersion } from '../../application-version';

// Older standalone clients display server errors but cannot parse the current grant.
function requireAgentProtocol(request: Request) {
  assert(
    request.headers.get(AGENT_PROTOCOL_HEADER) === String(AGENT_PROTOCOL),
    'agent_update_required',
    'Update your Athlete Panel client. Open /agent-setup/start.md on this instance, download the matching CLI and run connect again.',
    409,
  );
}

async function dispatch(request: Request, operation: string) {
  try {
    assert(
      isDeployedPluginEnabled('agent-bridge'),
      'plugin_disabled',
      'Agent access is disabled.',
      404,
    );
    const inventory = request.headers.get('x-athlete-panel-inventory');
    if (inventory !== null)
      assert(
        inventory === process.env.ATHLETE_PANEL_AGENT_INVENTORY,
        'release_changed',
        'The instance changed. Refresh discovery and review the request again.',
        409,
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
      requireAgentProtocol(request);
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
    if (operation === 'discover' && request.method === 'GET')
      return json(await discoverForToken(token));
    if (operation === 'access' && request.method === 'GET') {
      // Check credentials first so revoked profiles still receive invalid_grant.
      const access = await accessForToken(token);
      requireAgentProtocol(request);
      return json(access);
    }
    if (operation === 'connect' && request.method === 'GET') {
      const pairing = await pollConnection(token);
      if (pairing.status === 'approved') requireAgentProtocol(request);
      return json(pairing);
    }
    if (operation === 'connect-cancel' && request.method === 'POST')
      return json(await cancelConnection(token));
    const history =
      request.method === 'POST' &&
      ['history-discover', 'history-summary', 'history-records', 'history-context'].includes(
        operation,
      );
    // Validate before spending the shared demo budget or reading the request body.
    const chargeDemo =
      isPublicDemo() &&
      (history ||
        (isAgentOperation(operation) && agentOperations[operation].demoBudget) ||
        [
          'source-info',
          'context',
          'coaching-history',
          'race-matches',
          'propose-check',
          'propose',
        ].includes(operation));
    if (request.method === 'POST' && isAgentOperation(operation))
      await checkOperation(token, operation);
    else if (chargeDemo) await grantForToken(token);
    if (chargeDemo) {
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
    if (request.method === 'POST' && isAgentOperation(operation)) {
      const spec = agentOperations[operation];
      const input = agentSchemas[spec.input].parse(await readJson(request, spec.limit));
      const output = await agentHandlers[operation](token, input);
      return contractJson<unknown>(agentSchemas[spec.output], output);
    }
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
      const { body, uploads } = await readProposal(request, () => checkUploadAccess(token));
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
