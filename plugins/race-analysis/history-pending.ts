import { useEffect, useState } from 'react';
import { useWorkspace } from '@athlete-panel/ui';
import type { RaceHistoryResult } from '@athlete-panel/contracts';

// Optional owner-session enhancement. History and its agent response do not depend on Agent Bridge.
export function usePendingRaces(result?: RaceHistoryResult) {
  const { request, envelope, proposalFeed } = useWorkspace();
  const feed = proposalFeed ?? envelope;
  const enabled =
    envelope.plugins.some((p) => p.id === 'agent-bridge' && p.enabled) &&
    (!!feed.pendingProposalsPage.remaining || feed.proposals.some((p) => p.status === 'pending'));
  const [lookup, setLookup] = useState<{
    result: RaceHistoryResult;
    feed: typeof feed;
    items?: Map<string, string>;
  }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!enabled || !result?.rows.length) {
      setLookup(undefined);
      return;
    }
    let active = true;
    request('agent-bridge', 'pending-races', { raceIds: result.rows.map((r) => r.id) }).then(
      (rows) => {
        if (active)
          setLookup({
            result,
            feed,
            items: new Map(rows.map((row) => [row.raceId, row.proposalId])),
          });
      },
      () => {
        if (active) setLookup({ result, feed });
      },
    );
    return () => {
      active = false;
    };
  }, [request, result, enabled, feed, attempt]);
  const current = enabled && lookup?.feed === feed && lookup.result === result ? lookup : undefined;
  return {
    checking: enabled && !!result?.rows.length && !current,
    items: current?.items,
    failed: !!current && !current.items,
    retry: () => {
      setLookup(undefined);
      retry((n) => n + 1);
    },
  };
}
