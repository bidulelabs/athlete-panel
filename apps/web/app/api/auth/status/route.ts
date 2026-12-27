import { cookies } from 'next/headers';
import { ownerStatusSchema } from '@athlete-panel/contracts';
import {
  ownerLoginStatus,
  SESSION_COOKIE,
  findActiveSession,
} from '../../../../../../packages/host/src/auth';
import { contractJson, failure } from '../../../../../../packages/host/src/http';
export async function GET() {
  try {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const [status, session] = await Promise.all([ownerLoginStatus(), findActiveSession(token)]);
    return contractJson(ownerStatusSchema, { ...status, authenticated: session !== null });
  } catch (e) {
    return failure(e);
  }
}
