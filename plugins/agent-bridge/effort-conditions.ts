import {
  conditionTargetSchema,
  type ConditionCommand,
  type GrantScope,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import {
  assertConditionAccess,
  readConditions,
  projectConditions,
  changeConditions,
} from '../activity-records/public/server';
import { scopedGrantRead } from './grant-access';
export async function conditionsForToken(token: string, body: unknown) {
  const target = conditionTargetSchema.parse(body);
  return scopedGrantRead(
    token,
    async (tx, access, grantId) =>
      projectConditions(await readConditions(tx, target, { access, grantId })),
    assertConditionAccess,
  );
}
export function checkConditions(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  command: ConditionCommand,
  contextDigest: string,
) {
  return changeConditions(
    tx,
    { source: 'report', target: command.target, values: command.values, contextDigest },
    { access, grantId },
  );
}
