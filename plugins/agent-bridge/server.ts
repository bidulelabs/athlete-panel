import { previewRole, switchRole, approveConnection } from './role-approval';
import { outcomeDecisions } from './outcomes';
import { inspectImport, previewImport, applyImport } from './race-import';
import { stagedDownload } from './proposal-files';
import { coachingHistory, setDecisionVisibility } from './coaching-memory';
import {
  createGrant,
  proposalDetails,
  revokeGrant,
  applyProposal,
  rejectProposal,
  rejectProposals,
  reviewProposal,
  undoChange,
} from './service';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { changeWorkoutDates, inspectConnection, denyConnection } from './connections';
import { renewConnection } from './renewal';
import { forgetExpiredReads } from './planning-reads';
import {
  inboxPage,
  pendingRaces,
  inactiveGrantsPage,
  pastProposalsPage,
  pendingProposalsPage,
} from './workspace-lists';
export default {
  schedule: forgetExpiredReads,
  downloads: { file: stagedDownload(false), thumbnail: stagedDownload(true) },
  operations: {
    'outcome-decisions': outcomeDecisions,
    'coaching-history': coachingHistory,
    'decision-visibility': setDecisionVisibility,
    grant: createGrant,
    details: proposalDetails,
    'import-inspect': inspectImport,
    'import-preview': previewImport,
    'import-apply': applyImport,
    'inactive-grants': inactiveGrantsPage,
    'pending-proposals': pendingProposalsPage,
    'past-proposals': pastProposalsPage,
    revoke: revokeGrant,
    renew: renewConnection,
    'workout-dates': changeWorkoutDates,
    apply: applyProposal,
    review: reviewProposal,
    reject: rejectProposal,
    'reject-proposals': rejectProposals,
    'proposal-inbox': inboxPage,
    'pending-races': pendingRaces,
    undo: undoChange,
    connection: inspectConnection,
    'preview-role': previewRole,
    'switch-role': switchRole,
    'approve-connection': approveConnection,
    'deny-connection': denyConnection,
  },
} satisfies ServerPlugin;
