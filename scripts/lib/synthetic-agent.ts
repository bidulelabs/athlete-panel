import { randomUUID } from 'node:crypto';
import type { RoleReviewInput } from '../../packages/contracts/src';
import { startConnection, inspectConnection } from '../../plugins/agent-bridge/connections';
import { previewRole, approveConnection } from '../../plugins/agent-bridge/role-approval';
import type { OperationContext } from '../../packages/plugin-sdk/src';

// Synthetic workflows exercise the same handshake as the owner and CLI.
export async function pairSyntheticAgent(
  options: Partial<Omit<RoleReviewInput, 'kind' | 'id' | 'terms' | 'reviewedAt'>> = {},
  context?: OperationContext,
) {
  const label = options.label ?? 'Synthetic coach';
  const { id, token, code } = await startConnection({ label }, randomUUID());
  const { reviewedAt } = await inspectConnection({ id }, context);
  const choice: RoleReviewInput = {
    kind: 'pair',
    id,
    terms: 1,
    label,
    role: 'Full coaching',
    expiresInHours: 720,
    weekStartsOn: 1,
    reviewedAt: reviewedAt!,
    ...options,
  };
  const { review } = await previewRole(choice, context);
  const { grant } = await approveConnection({ choice, review, code }, context);
  if (!grant) throw new Error('Synthetic approval failed.');
  return { grant: { ...grant, revoked: false }, token };
}
