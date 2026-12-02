import { cookies } from 'next/headers';
import { ownerStatusSchema } from '@athlete-panel/contracts';
import {
  ownerConfigured,
  SESSION_COOKIE,
  sessionExpiry,
} from '../../../../../../packages/host/src/auth';
import { contractJson, failure } from '../../../../../../packages/host/src/http';
export async function GET() {
  try {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const [configured, expiry] = await Promise.all([ownerConfigured(), sessionExpiry(token)]);
    return contractJson(ownerStatusSchema, { configured, authenticated: expiry !== null });
  } catch (e) {
    return failure(e);
  }
}
