import { cookies } from 'next/headers';
import { ownerPasswordInputSchema } from '@athlete-panel/contracts';
import {
  loginClient,
  requireOrigin,
  SESSION_COOKIE,
  sessionCookie,
  setOwnerPassword,
} from '../../../../../../packages/host/src/auth';
import { failure, json, readJson } from '../../../../../../packages/host/src/http';

export async function POST(request: Request) {
  try {
    requireOrigin(request);
    const input = ownerPasswordInputSchema.parse(await readJson(request, 4096));
    const jar = await cookies();
    const token = await setOwnerPassword(
      input,
      jar.get(SESSION_COOKIE)?.value,
      loginClient(request),
    );
    jar.set(sessionCookie(token));
    return json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}
