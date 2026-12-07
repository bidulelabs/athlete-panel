import { cookies } from 'next/headers';
import { ownerStatusSchema } from '@athlete-panel/contracts';
import {
  ownerConfigured,
  SESSION_COOKIE,
  findActiveSession,
} from '../../../../../../packages/host/src/auth';
import { contractJson, failure } from '../../../../../../packages/host/src/http';
export async function GET() {
  try {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const [configured, session] = await Promise.all([ownerConfigured(), findActiveSession(token)]);
    return contractJson(ownerStatusSchema, { configured, authenticated: session !== null });
  } catch (e) {
    return failure(e);
  }
}
