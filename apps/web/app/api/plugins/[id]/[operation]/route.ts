import {
  demoSessionHash,
  PUBLIC_DEMO_MUTATION_BUDGET,
  requireDemoOperationAllowed,
} from '../../../../../../../instance/public-demo';
import { operationContract } from '@athlete-panel/contracts';
import { cookies } from 'next/headers';
import { servers } from '../../../../../../../instance/registry.server';
import {
  loginClient,
  requireSession,
  requireOrigin,
  SESSION_COOKIE,
} from '../../../../../../../packages/host/src/auth';
import { failure, json, readJson, contractJson } from '../../../../../../../packages/host/src/http';
import {
  setPluginActivation,
  isDeployedPluginEnabled,
} from '../../../../../../../packages/host/src/plugins';
import { assert } from '../../../../../../../packages/host/src/errors';
import type { ServerPlugin } from '../../../../../../../packages/plugin-sdk/src';
import { operationHandler } from '../../../../../../../packages/host/src/operation-dispatch';
import { isPublicDemo } from '../../../../../../../packages/host/src/public-demo';
import { consumeRequestBudget } from '../../../../../../../packages/host/src/request-budget';
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; operation: string }> },
) {
  try {
    requireOrigin(request);
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    await requireSession(token);
    const { id, operation } = await params;
    requireDemoOperationAllowed(id, operation);
    const contract = operationContract(id, operation);
    if (isPublicDemo() && !contract?.readOnly) {
      await consumeRequestBudget(PUBLIC_DEMO_MUTATION_BUDGET, loginClient(request));
    }
    const body = await readJson(request);
    if (id === 'host' && operation === 'plugins')
      return contractJson(
        operationContract('host', 'plugins')!.output,
        await setPluginActivation(body),
      );
    assert(isDeployedPluginEnabled(id), 'plugin_disabled', 'This plugin is not enabled.', 404);
    const handler = operationHandler(servers as Record<string, ServerPlugin>, id, operation);
    const result = await handler(contract ? contract.input.parse(body) : body, {
      actor: 'owner',
      demoSessionHash: demoSessionHash(token),
    });
    return contract ? contractJson(contract.output, result) : json(result);
  } catch (e) {
    return failure(e);
  }
}
