import { useEffect, useState } from 'react';
import { useWorkspace } from '@athlete-panel/ui';
import {
  raceProposalLabels,
  type OwnerPendingRace,
  type RaceHistoryResult,
} from '@athlete-panel/contracts';

// Optional owner-session enhancement. History and its agent response do not depend on Agent Bridge.
export type PendingAction = {
  id: string;
  labels: string[];
  kinds: OwnerPendingRace['kind'][];
  title?: string;
};
export function usePendingRaces(result?: RaceHistoryResult | string) {
  const { request, envelope, proposalFeed } = useWorkspace();
  const feed = proposalFeed ?? envelope;
  const enabled =
    envelope.plugins.some((p) => p.id === 'agent-bridge' && p.enabled) &&
    (!!feed.pendingProposalsPage.remaining || feed.proposals.some((p) => p.status === 'pending'));
  const [lookup, setLookup] = useState<{
    result: RaceHistoryResult | string;
    feed: typeof feed;
    items?: Map<string, PendingAction[]>;
  }>();
  const hasRows = typeof result === 'string' || !!result?.rows.length;
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!enabled || !hasRows || !result) {
      setLookup(undefined);
      return;
    }
    let active = true;
    request('agent-bridge', 'pending-races', {
      raceIds: typeof result === 'string' ? [result] : result.rows.map((r) => r.id),
    }).then(
      (rows) => {
        if (!active) return;
        const items = new Map<string, PendingAction[]>();
        for (const row of rows) {
          const actions = items.get(row.raceId) ?? [];
          const current = actions.find((a) => a.id === row.proposalId);
          const title = feed.proposals.find((p) => p.id === row.proposalId)?.title;
          const label = raceProposalLabels[row.kind];
          if (current) {
            current.labels.push(label);
            current.kinds.push(row.kind);
          } else
            actions.push({
              id: row.proposalId,
              title: title ?? undefined,
              labels: [label],
              kinds: [row.kind],
            });
          items.set(row.raceId, actions);
        }
        setLookup({ result, feed, items });
      },
      () => {
        if (active) setLookup({ result, feed });
      },
    );
    return () => {
      active = false;
    };
  }, [request, result, enabled, feed, attempt, hasRows]);
  const current = enabled && lookup?.feed === feed && lookup.result === result ? lookup : undefined;
  return {
    checking: enabled && hasRows && !current,
    items: current?.items,
    failed: !!current && !current.items,
    retry: () => {
      setLookup(undefined);
      retry((n) => n + 1);
    },
  };
}
