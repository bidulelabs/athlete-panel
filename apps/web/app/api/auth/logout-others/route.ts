import { cookies } from 'next/headers';
import {
  logoutOtherDevices,
  requireOrigin,
  SESSION_COOKIE,
} from '../../../../../../packages/host/src/auth';
import { assert } from '../../../../../../packages/host/src/errors';
import { failure, json } from '../../../../../../packages/host/src/http';
import { isPublicDemo } from '../../../../../../packages/host/src/public-demo';
export async function POST(request: Request) {
  try {
    requireOrigin(request);
    assert(
      !isPublicDemo(),
      'public_demo_restricted',
      'Signing out other devices is disabled in the public demo.',
      403,
    );
    await logoutOtherDevices((await cookies()).get(SESSION_COOKIE)?.value);
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
