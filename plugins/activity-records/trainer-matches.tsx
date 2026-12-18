'use client';
import { activityProviderLabel, type OperationOutput } from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  useAction,
  useWorkspace,
  duration,
  requestId,
} from '@athlete-panel/ui';
import { useEffect, useState } from 'react';

type Pair = OperationOutput<'activity-records', 'ride-matches'>[number];
export function TrainerMatches({
  from,
  to,
  trainerId,
}: {
  from: string;
  to: string;
  trainerId?: string;
}) {
  const { request, read, data } = useWorkspace();
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [failed, setFailed] = useState(false);
  const action = useAction();
  useEffect(() => {
    let stale = false;
    request('activity-records', 'ride-matches', { from, to }).then(
      (rows) => {
        if (!stale) {
          setPairs(trainerId ? rows.filter((row) => row.trainer.id === trainerId) : rows);
          setFailed(false);
        }
      },
      () => {
        if (!stale) setFailed(true);
      },
    );
    return () => {
      stale = true;
    };
  }, [from, to, request, read, trainerId]);
  function label(a: Pair['watch']) {
    return (
      activityProviderLabel(a.provider) +
      ' · ' +
      a.title +
      ' · ' +
      new Date(a.startedAt).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: data.profile?.timezone,
      }) +
      ' · ' +
      duration(a.durationSeconds ?? 0)
    );
  }
  function resolve(pair: Pair, combine: boolean) {
    const ref = (a: Pair['watch']) => ({ id: a.id, expectedRevision: a.revision });
    void action.run(async () => {
      await request('activity-records', 'resolve-ride', {
        trainer: ref(pair.trainer),
        watch: ref(pair.watch),
        combine,
        idempotencyKey: requestId(),
      });
      setPairs((old) =>
        old.filter(
          (row) =>
            row.watch.id !== pair.watch.id || (!combine && row.trainer.id !== pair.trainer.id),
        ),
      );
    });
  }
  if (failed) return <p role="status">Could not check for duplicate rides. Reload to try again.</p>;
  if (!pairs.length) return null;
  return (
    <section className="callout">
      <h2>Possible duplicate rides</h2>
      <p>
        Combine the same ride to count it once. Trainer values take priority. Your watch fills in
        missing measurements.
      </p>
      {pairs.map((pair) => (
        <div key={pair.trainer.id + pair.watch.id}>
          <p>{label(pair.trainer)}</p>
          <p>{label(pair.watch)}</p>
          {pair.linkedElsewhere && (
            <p>Unlink the watch activity from its workout before combining.</p>
          )}
          <Button
            disabled={action.busy || pair.linkedElsewhere}
            onClick={() => resolve(pair, true)}
          >
            Combine rides
          </Button>{' '}
          <Button variant="outline" disabled={action.busy} onClick={() => resolve(pair, false)}>
            Keep separate
          </Button>
        </div>
      ))}
      <ErrorMessage error={action.error} />
    </section>
  );
}
