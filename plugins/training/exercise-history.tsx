'use client';
import { useEffect, useState } from 'react';
import { History, ChevronDown, ChevronRight, MinusCircle } from 'lucide-react';
import {
  activityProviderLabel,
  type StrengthExercise,
  type StrengthHistoryResult,
  type StrengthSession,
} from '@athlete-panel/contracts';
import { Button, dateLabel, useWorkspace } from '@athlete-panel/ui';
import { strengthTarget } from './strength-comparison';
import { equipmentLabel, loadLabel, sessionLabel, setCounts, setUnit } from './strength-display';
import './strength-history.css';

function day(date: string) {
  return dateLabel(date, { day: 'numeric', month: 'short' });
}
function HistoryRow({ session: s, imperial }: { session: StrengthSession; imperial: boolean }) {
  const source = s.source === 'manual' ? 'Manual' : activityProviderLabel(s.source) + ' linked';
  const sets = s.sets;
  const weights = sets.map((set) => loadLabel(set, imperial));
  const items = sets.map((set) => equipmentLabel(set, imperial));
  const unique = (values: string[]) => (new Set(values).size === 1 ? values[0] : values.join(', '));
  return (
    <a
      className="strength-row"
      href={s.ownerPath}
      target="_blank"
      rel="noreferrer"
      aria-label={
        'Open ' +
        s.exerciseName +
        ' · ' +
        s.performedDate +
        ' · ' +
        sessionLabel(s, imperial) +
        ' · ' +
        source +
        ' · ' +
        s.status +
        ' in a new tab'
      }
    >
      <time dateTime={s.performedDate} title={s.performedDate}>
        {day(s.performedDate)}
      </time>
      <strong>{setCounts(s)}</strong>
      <strong>{unique(weights)}</strong>
      <span className="strength-meta">
        <small>
          {source}
          {s.status === 'partial' ? ' · Partial' : ''}
        </small>
        <small>{unique(items)}</small>
      </span>
      <ChevronRight size={14} aria-hidden="true" />
    </a>
  );
}

type Props = {
  workoutId: string;
  exercise: StrengthExercise;
  imperial: boolean;
  date: string | null;
};
export function ExerciseHistory(props: Props) {
  const { read, disconnected } = useWorkspace();
  // Reset the page when the workspace refreshes, including a correction or undo of a different workout.
  if (disconnected) return null;
  return (
    <HistoryPages
      key={JSON.stringify([props.workoutId, props.exercise, props.date, read.receivedAt])}
      {...props}
    />
  );
}
function HistoryPages({ workoutId, exercise, imperial, date }: Props) {
  const { request } = useWorkspace();
  const [target] = useState(() => strengthTarget(exercise));
  const [pages, setPages] = useState<StrengthHistoryResult[]>([]);
  const [after, setAfter] = useState<StrengthHistoryResult['next']>(null);
  const [attempt, retry] = useState(0);
  const [failed, fail] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    request('training', 'strength-history', {
      target,
      excludeWorkoutId: workoutId,
      ...(date ? { to: date } : {}),
      ...(after ? { after } : {}),
    })
      .then(
        (page) => {
          if (active) setPages((existing) => [...existing, page]);
        },
        () => {
          if (active) fail(true);
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [request, target, date, workoutId, after, attempt]);
  const sessions = pages.flatMap((p) => p.sessions);
  const [first] = sessions;
  const excluded = pages.flatMap((p) => p.excluded);
  const skipped = excluded.find((s) => s.reason.startsWith('Skipped'));
  const other = excluded.filter((s) => s !== skipped);
  const next = pages.at(-1)?.next;
  const error = failed && (
    <Button
      variant="link"
      type="button"
      onClick={() => {
        fail(false);
        setLoading(true);
        retry(attempt + 1);
      }}
    >
      History unavailable · Retry
    </Button>
  );
  if (!first && !next && excluded.every((s) => s.reason.startsWith('Skipped')))
    return error || (loading ? null : <p className="form-footnote">No comparable sets yet.</p>);
  return (
    <details className="strength-history">
      <summary>
        <History size={15} aria-hidden="true" />
        <span>
          {first ? (
            <>
              <span>
                Last performed · {day(first.performedDate)} · {first.sets.length}{' '}
                {first.sets.length === 1 ? 'set' : 'sets'}
              </span>
              <strong>{sessionLabel(first, imperial, true)}</strong>
            </>
          ) : (
            'Exercise history · No comparable sets'
          )}
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="strength-list">
        <strong>Exercise history</strong>
        {skipped && (
          <span className="strength-skipped">
            <MinusCircle size={13} aria-hidden="true" />
            {day(skipped.performedDate)} · {skipped.reason}
          </span>
        )}
        {first && (
          <div className="strength-row strength-columns">
            <span>Performed</span>
            <span>
              {first.measure === 'hold'
                ? 'Hold · ' + setUnit(first)
                : first.perSide
                  ? 'Reps per side'
                  : 'Reps'}
            </span>
            <span>Load</span>
          </div>
        )}
        {sessions.map((s) => (
          <HistoryRow key={s.workoutId} session={s} imperial={imperial} />
        ))}
        {!!other.length && (
          <details>
            <summary>
              {other.length} {other.length === 1 ? 'entry' : 'entries'} not compared
            </summary>
            {other.map((s) => (
              <p key={s.workoutId}>
                {day(s.performedDate)} · {s.reason}
              </p>
            ))}
          </details>
        )}
        {error ||
          (next && (
            <Button
              type="button"
              variant="link"
              disabled={loading}
              onClick={() => {
                setLoading(true);
                setAfter(next);
              }}
            >
              {loading ? 'Loading…' : 'Older sessions'}
            </Button>
          ))}
      </div>
    </details>
  );
}
