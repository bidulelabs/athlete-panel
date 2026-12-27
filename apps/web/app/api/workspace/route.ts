import { cookies } from 'next/headers';
import { demoSessionHash } from '../../../../../instance/public-demo';
import { readWorkspaceResponse } from '../../../../../instance/workspace-response';
import {
  applicationVersionSchema,
  dateSchema,
  workspaceWorkoutScopeSchema,
} from '../../../../../packages/contracts/src';
import {
  requireActiveSession,
  SESSION_COOKIE,
  sessionCookie,
} from '../../../../../packages/host/src/auth';
import { assert } from '../../../../../packages/host/src/errors';
import { failure, json } from '../../../../../packages/host/src/http';
// Inlined into the server bundle by next.config.ts.
declare const ATHLETE_PANEL_WEB_BUILD: string;
const applicationVersion = applicationVersionSchema.parse(JSON.parse(ATHLETE_PANEL_WEB_BUILD));

export async function GET(request: Request) {
  try {
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    const session = await requireActiveSession(token);
    const url = new URL(request.url);
    const from = dateSchema.parse(url.searchParams.get('from')),
      to = dateSchema.parse(url.searchParams.get('to'));
    assert(
      from <= to && Date.parse(to) - Date.parse(from) <= 121 * 86400000,
      'invalid_range',
      'Choose a date range of at most 121 days.',
    );
    const workoutScope = workspaceWorkoutScopeSchema.parse(
      url.searchParams.get('workouts') ?? undefined,
    );
    const response = json({
      ...(await readWorkspaceResponse({ from, to }, workoutScope, demoSessionHash(token))),
      applicationVersion,
    });
    // Only the workspace reader holding the cross-tab session lock opts in.
    // A delayed, uncoordinated read must never overwrite a rotated cookie.
    if (session.persistent && token && request.headers.get('X-Athlete-Renew-Session') === '1')
      jar.set(sessionCookie(token));
    response.headers.set('X-Athlete-Session-Expires', session.offlineUntil.toISOString());
    return response;
  } catch (e) {
    return failure(e);
  }
}
