import type { WorkspaceEnvelope } from '@athlete-panel/contracts';

export function pendingProposalCount({
  proposals,
  pendingProposalsPage,
}: Pick<WorkspaceEnvelope, 'proposals' | 'pendingProposalsPage'>) {
  return (
    proposals.filter((proposal) => proposal.status === 'pending').length +
    pendingProposalsPage.remaining
  );
}
