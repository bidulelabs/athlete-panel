import { cookies } from 'next/headers';
import { requireSession, SESSION_COOKIE } from '../../../../../../packages/host/src/auth';
import { failure } from '../../../../../../packages/host/src/http';
import { assert } from '../../../../../../packages/host/src/errors';
import { isDeployedPluginEnabled } from '../../../../../../packages/host/src/plugins';
import { isPublicDemo } from '../../../../../../packages/host/src/public-demo';
import { checkSchema } from '../../../../../../packages/host/src/schema';

/** Redirect target of the COROS MCP authorization (sleep, steps and stress). */
export async function GET(request: Request) {
  try {
    assert(!isPublicDemo(), 'public_demo_restricted', 'COROS is disabled in the public demo.', 403);
    assert(isDeployedPluginEnabled('coros'), 'plugin_disabled', 'COROS import is disabled.', 404);
    await requireSession((await cookies()).get(SESSION_COOKIE)?.value);
    await checkSchema();
    const { completeSleepAuthorization } =
      await import('../../../../../../plugins/coros/public/server');
    const params = new URL(request.url).searchParams;
    const origin = process.env.APP_ORIGIN ?? new URL(request.url).origin;
    let path: string;
    try {
      path = await completeSleepAuthorization(params);
    } catch (error) {
      console.warn(
        'COROS sleep authorization failed:',
        error instanceof Error ? error.message : error,
      );
      path = '/coros?sleep=failed';
    }
    return Response.redirect(new URL(path, origin), 303);
  } catch (error) {
    return failure(error);
  }
}
