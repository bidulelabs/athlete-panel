'use client';
import { useEffect, useRef, useState } from 'react';
import { Eye, FileCheck2, Plus, ShieldCheck } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  EmptyState,
  PageHeader,
  dateLabel,
  useWorkspace,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { planningScope, type ProposalSummary } from '@athlete-panel/contracts';
import { ConnectAgentDialog, ConnectionApproval } from './connections-client';
import { ConnectedAgents } from './connections-list';
import { AgentList, useAgentList } from './agent-list';
import { AgentHistory } from './history-client';
import { ProposalLoader, type ProposalReceipt } from './proposal-dialog';
import { AppliedProposal } from './proposal-receipt';
import './review.css';
import './workspace.css';

function ProposalRow({ item, onReview }: { item: ProposalSummary; onReview: () => void }) {
  const { from, to } = item.dateBounds;
  const dateOptions = { day: 'numeric', month: 'short', year: 'numeric' } as const;
  return (
    <div className="proposal-row agent-proposal-row">
      <div className="agent-row-copy">
        <strong className="agent-summary-preview">{item.summary || 'Training adjustment'}</strong>
        <p className="agent-row-meta">
          {from && (
            <span>
              {dateLabel(from, dateOptions)}
              {to && to !== from && ` – ${dateLabel(to, dateOptions)}`}
            </span>
          )}
          <span>
            {item.affectedCount} change{item.affectedCount === 1 ? '' : 's'}
          </span>
          <span>
            Submitted{' '}
            {new Date(item.createdAt).toLocaleString('en-GB', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </span>
        </p>
      </div>
      <div className="agent-row-actions">
        <Badge className="badge">{item.undoneAt ? 'Undone' : item.status}</Badge>
        <Button variant="outline" onClick={onReview}>
          <Eye size={16} aria-hidden="true" />
          {item.status === 'pending' ? 'Review' : 'View details'}
        </Button>
      </div>
    </div>
  );
}

export default function AgentBridgePage(_: PluginPageProps) {
  const { envelope, request, publicDemo } = useWorkspace();
  const [raceId, setRaceId] = useState<string | null>(null);
  const [tab, setTab] = useState('proposals');
  const connectedAgentsTab = useRef<HTMLButtonElement>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectionId, setConnectionId] = useState<string | null>(null);
  const [proposalId, setProposalId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ProposalReceipt | null>(null);
  useEffect(() => {
    const address = new URLSearchParams(window.location.search);
    setConnectionId(address.get('connect'));
    const race = address.get('race');
    setRaceId(race);
    if (race && !publicDemo) setConnectOpen(true);
  }, [publicDemo]);
  const pending = useAgentList(
    envelope.proposals.filter((item) => item.status === 'pending'),
    envelope.pendingProposalsPage,
    (before) => request('agent-bridge', 'pending-proposals', { before }),
  );
  const past = useAgentList(
    envelope.proposals.filter((item) => item.status !== 'pending'),
    envelope.agentArchives.pastProposals,
    (before) => request('agent-bridge', 'past-proposals', { before }),
  );
  const hasPlanningAccess = envelope.grants.some(
    (grant) => !grant.revoked && Date.parse(grant.expiresAt) > Date.now() && planningScope(grant),
  );
  const proposalRow = (item: ProposalSummary) => (
    <ProposalRow key={item.id} item={item} onReview={() => setProposalId(item.id)} />
  );
  if (connectionId)
    return (
      <ConnectionApproval
        id={connectionId}
        onDone={() => {
          window.history.replaceState(null, '', '/agent');
          setConnectionId(null);
          setTab('grants');
          window.requestAnimationFrame(() => connectedAgentsTab.current?.focus());
        }}
      />
    );
  return (
    <div className="agent-workspace">
      <PageHeader
        title="Agent workspace"
        actions={
          <>
            <AgentHistory />
            <Button variant="default" disabled={publicDemo} onClick={() => setConnectOpen(true)}>
              <Plus size={16} aria-hidden="true" />
              Connect an agent
            </Button>
          </>
        }
      />
      {publicDemo && (
        <Alert role="status" className="callout">
          You can open and inspect sample proposals in the shared public demo. Connecting agents and
          applying, rejecting or revoking access are disabled.
        </Alert>
      )}
      {receipt && (
        <AppliedProposal key={receipt.id} receipt={receipt} onDismiss={() => setReceipt(null)} />
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="workspace-tabs agent-tabs" aria-label="Agent workspace sections">
          <TabsTrigger value="proposals">
            Proposals{pending.total ? ` · ${pending.total}` : ''}
          </TabsTrigger>
          <TabsTrigger value="grants" ref={connectedAgentsTab}>
            Connected agents
          </TabsTrigger>
        </TabsList>
        <TabsContent value="proposals">
          {pending.total ? (
            <AgentList list={pending} renderRow={proposalRow} />
          ) : (
            <EmptyState icon={<FileCheck2 size={26} />} title="No proposals awaiting review">
              {hasPlanningAccess
                ? 'Ask your agent to propose a training adjustment.'
                : 'Connect an agent with proposal access to suggest training changes.'}
            </EmptyState>
          )}
          <AgentList archiveTitle="Past proposals" list={past} renderRow={proposalRow} />
        </TabsContent>
        <TabsContent value="grants">
          <ConnectedAgents />
        </TabsContent>
      </Tabs>
      <details className="agent-sharing">
        <summary>
          <ShieldCheck size={16} aria-hidden="true" />
          About shared data
        </summary>
        <p>
          Garmin keys and server secrets are excluded. Data you share with an external model follows
          that provider’s privacy practices.
        </p>
      </details>
      {connectOpen && <ConnectAgentDialog raceId={raceId} onClose={() => setConnectOpen(false)} />}
      {proposalId && (
        <ProposalLoader
          key={proposalId}
          id={proposalId}
          onClose={() => setProposalId(null)}
          onApplied={setReceipt}
        />
      )}
    </div>
  );
}
