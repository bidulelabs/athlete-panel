'use client';
import { useEffect, useRef, useState } from 'react';
import { Plus, ShieldCheck } from 'lucide-react';
import {
  Alert,
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  PageHeader,
  useWorkspace,
  type PluginPageProps,
} from '@athlete-panel/ui';

import { ConnectAgentDialog } from './connect-agent-dialog';
import { ConnectionApproval } from './connections-client';
import { ConnectedAgents } from './connections-list';
import { ProposalInbox } from './proposal-inbox';
import { AgentHistory } from './history-client';
import { ProposalLoader, type ProposalReceipt } from './proposal-dialog';
import { AppliedProposal } from './proposal-receipt';
import './review.css';
import './workspace.css';

export default function AgentBridgePage(_: PluginPageProps) {
  const { envelope, proposalFeed = envelope, publicDemo, data, navigate } = useWorkspace();
  const [fromHistory, setFromHistory] = useState(false);
  const [returnId, setReturnId] = useState<string | null>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const returnRace =
    returnId && envelope.plugins.some((plugin) => plugin.id === 'race-analysis' && plugin.enabled)
      ? data.events.find((event) => event.kind === 'race' && event.id === returnId)
      : undefined;
  const [raceId, setRaceId] = useState<string | null>(null);
  const [tab, setTab] = useState('proposals');
  const connectedAgentsTab = useRef<HTMLButtonElement>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectionId, setConnectionId] = useState<string | null>(null);

  const [decisionId, setDecisionId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ProposalReceipt | null>(null);
  useEffect(() => {
    const address = new URLSearchParams(window.location.search);
    setConnectionId(address.get('connect'));
    setDecisionId(address.get('proposal'));
    if (address.has('proposal')) {
      setReturnId(address.get('returnRace'));
      // Only offer Back on an internal navigation, never an externally opened review link.
      setFromHistory(
        address.get('fromHistory') === '1' && window.history.state?.athletePanelPosition > 0,
      );
    }
    const race = address.get('race');
    setRaceId(race);
    if (race) setConnectOpen(true);
  }, []);
  const pending =
    proposalFeed.proposals.filter((p) => p.status === 'pending').length +
    proposalFeed.pendingProposalsPage.remaining;
  if (connectionId)
    return (
      <ConnectionApproval
        id={connectionId}
        onDone={() => {
          window.history.replaceState(window.history.state, '', '/agent');
          setConnectionId(null);
          setTab('grants');
          window.requestAnimationFrame(() => connectedAgentsTab.current?.focus());
        }}
      />
    );
  return (
    <div className="agent-workspace">
      {decisionId && (
        <ProposalLoader
          id={decisionId}
          onApplied={setReceipt}
          onClose={() => {
            // A decision may finish after Back or after opening another proposal.
            const { pathname, search } = window.location;
            if (pathname !== '/agent' || new URLSearchParams(search).get('proposal') !== decisionId)
              return;
            setDecisionId(null);
            window.history.replaceState(window.history.state, '', '/agent');
            requestAnimationFrame(() => {
              if (window.location.pathname === '/agent' && !window.location.search)
                returnButton.current?.focus();
            });
          }}
        />
      )}
      <PageHeader
        title="Agent workspace"
        actions={
          <>
            <AgentHistory />
            <Button
              variant="default"
              onClick={(event) => {
                // WebKit can leave the tapped button unfocused. Give Modal a return target.
                event.currentTarget.focus({ preventScroll: true });
                setConnectOpen(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              Connect an agent
            </Button>
          </>
        }
      />
      {fromHistory && envelope.plugins.some((p) => p.id === 'race-analysis' && p.enabled) && (
        <Button variant="outline" ref={returnButton} onClick={() => window.history.back()}>
          Back to race history
        </Button>
      )}
      {returnRace && (
        <Button
          variant="outline"
          ref={returnButton}
          onClick={() => navigate('/races?race=' + returnRace.id + '&tab=overview&fromAgent=1')}
        >
          Back to {returnRace.title} · {returnRace.date}
        </Button>
      )}
      {publicDemo && (
        <Alert role="status" className="callout">
          You can apply or reject your agent’s proposals in this browser session. Everyone can see
          changes you apply to the shared calendar. Use made-up data only.
        </Alert>
      )}
      {receipt && (
        <AppliedProposal
          key={receipt.id}
          receipt={receipt}
          onReview={(id) => {
            window.history.replaceState(window.history.state, '', '/agent?proposal=' + id);
            setDecisionId(id);
          }}
          onDismiss={() => setReceipt(null)}
        />
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="workspace-tabs agent-tabs" aria-label="Agent workspace sections">
          <TabsTrigger value="proposals">Proposals{pending ? ` · ${pending}` : ''}</TabsTrigger>
          <TabsTrigger value="grants" ref={connectedAgentsTab}>
            Connected agents
          </TabsTrigger>
        </TabsList>
        <TabsContent value="proposals">
          <ProposalInbox onApplied={setReceipt} />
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
    </div>
  );
}
