'use client';
import { useEffect, useState } from 'react';
import { Target } from 'lucide-react';
import {
  Button,
  Checkbox,
  ErrorMessage,
  Field,
  Input,
  NativeSelect,
  Switch,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import {
  strengthExerciseId,
  totalEquipmentWeight,
  type Activity,
  type Benchmark,
  type BenchmarkCommand,
  type BenchmarkPage,
  type BenchmarkProtocol,
  type StrengthExercise,
  type Workout,
} from '@athlete-panel/contracts';
import { matchesStrengthTarget, strengthTarget } from './strength-comparison';
import { BenchmarkHistory, clock, day, protocolCaption } from './benchmark-history';
import './benchmarks.css';

type Draft = {
  choice: string;
  name: string;
  amount?: number;
  lap?: number;
  confirmed?: boolean;
  newId: string;
  attemptId: string;
};
type TargetRow = {
  workoutId?: string;
  activity?: Activity;
  exercise?: StrengthExercise;
  exerciseId?: string;
};
function tracked(b: Benchmark, row: TargetRow) {
  return b.links.find(
    ({ source: s }) =>
      s.exerciseId === row.exerciseId &&
      ((row.workoutId && s.workoutId === row.workoutId) ||
        (row.activity && s.activityId === row.activity.id)),
  );
}
function metricAmount(p: BenchmarkProtocol) {
  return p.metric === 'averagePower'
    ? p.durationSeconds
    : p.metric === 'climbTime'
      ? p.distanceMeters
      : p.loadKg;
}
function newProtocol(
  choice: string,
  amount: number,
  exercise?: StrengthExercise,
): BenchmarkProtocol {
  if (exercise) {
    const target = strengthTarget(exercise);
    if (
      target.loadKind === 'assisted' ||
      target.loadKind === 'unknown' ||
      (target.loadKind === 'external' && !amount)
    )
      throw new Error(
        'Choose bodyweight or a known external load under Exercise matching and counting.',
      );
    return {
      metric: 'firstSet',
      target,
      unit: target.measure === 'hold' ? 's' : 'reps',
      timing: 'performed',
      direction: 'higher',
      loadKg: target.loadKind === 'bodyweight' ? 0 : amount,
    };
  }
  return choice === 'climbTime'
    ? {
        metric: 'climbTime',
        timing: 'elapsed',
        direction: 'lower',
        unit: 's',
        distanceMeters: amount,
        confirmation: 'same climb',
      }
    : {
        metric: 'averagePower',
        timing: 'elapsed',
        direction: 'higher',
        unit: 'W',
        durationSeconds: amount,
      };
}

function Latest({ benchmarkId }: { benchmarkId: string }) {
  const { request } = useWorkspace();
  const [value, setValue] = useState('Checking history…');
  useEffect(() => {
    let active = true;
    request('training', 'benchmarks', { benchmarkId }).then(
      ({ results: r }) => {
        const row = r?.attempts.find((a) => a.ref.attemptId === r.latestId);
        if (active)
          setValue(
            row
              ? 'Last result ' + row.value + ' ' + row.unit + ' on ' + day(row.date)
              : 'No eligible result yet',
          );
      },
      () => {
        if (active) setValue('History unavailable');
      },
    );
    return () => {
      active = false;
    };
  }, [request, benchmarkId]);
  return <>{value}</>;
}

export function useBenchmarkDraft(
  sport: string,
  workoutId: string | undefined,
  exercises: StrengthExercise[],
  activity?: Activity,
  source?: BenchmarkPage['source'],
  completed = false,
) {
  const { data } = useWorkspace();
  // Preserve the protocol revision the owner saw, even across a workspace refresh.
  const [definitions] = useState(data.benchmarks);
  const [edits, setEdits] = useState<Record<string, Draft>>((): Record<string, Draft> => {
    if (!activity || definitions.some((b) => tracked(b, { activity, workoutId }))) return {};
    return {
      workout: {
        choice: sport === 'cycling' ? 'averagePower' : 'climbTime',
        name: activity.title.slice(0, 100),
        newId: requestId(),
        attemptId: requestId(),
      },
    };
  });
  const rows: TargetRow[] = [
    { workoutId, activity },
    ...exercises.map((exercise, i) => ({
      workoutId,
      exercise,
      exerciseId: strengthExerciseId(exercise, i),
    })),
  ];
  function state(row: TargetRow) {
    const key = row.exerciseId ?? 'workout';
    const original = definitions.find((b) => tracked(b, row));
    const link = original && tracked(original, row);
    const draft = edits[key];
    const choice = draft?.choice ?? original?.id ?? '';
    const b = definitions.find((x) => x.id === choice);
    const p = b?.protocols.at(-1);
    const metric = p?.metric ?? (row.exercise ? 'firstSet' : choice);
    const amount =
      draft?.amount ??
      (p
        ? metricAmount(p)
        : row.exercise
          ? (totalEquipmentWeight(row.exercise.equipment) ?? row.exercise.weightKg ?? 0)
          : metric === 'climbTime'
            ? Math.round(activity?.distanceMeters ?? 1000)
            : Math.min(86400, Math.max(1, Math.round(activity?.durationSeconds ?? 1200))));
    return { key, original, link, draft, choice, b, p, metric, amount };
  }
  function commands(rest = false) {
    const out: BenchmarkCommand[] = [];
    for (const row of rows) {
      const { original, link, draft, choice, b, p, amount } = state(row);
      if (!draft && !rest) {
        if (original && original.sport !== sport)
          throw new Error('Turn off benchmark tracking before changing sports.');
        continue;
      }
      const revising = p && amount !== metricAmount(p);
      if (revising && b) {
        const protocol =
          p.metric === 'averagePower'
            ? { ...p, durationSeconds: amount }
            : p.metric === 'climbTime'
              ? { ...p, distanceMeters: amount }
              : { ...p, loadKg: amount };
        out.push({ action: 'benchmark.revise', id: b.id, expectedRevision: b.revision, protocol });
        if (completed && link && original === b) continue;
      }
      if (!rest && original && link && original === b && !revising) {
        if (
          !activity ||
          (draft?.lap === link.source.lap && !!draft?.confirmed === !!link.source.confirmedClimb)
        )
          continue;
        if (link.protocolVersion !== b.protocols.length)
          throw new Error(
            'This effort belongs to an earlier protocol. Detach it first to use the current version.',
          );
      }
      if (original && link)
        out.push({
          action: 'benchmark.detach',
          id: original.id,
          expectedRevision: original.revision,
          attemptId: link.attemptId,
        });
      if (!choice || !draft || rest) continue;
      if (b && sport !== b.sport) throw new Error('Select a benchmark for this sport.');
      const id = b?.id ?? draft.newId;
      if (!b)
        out.push({
          action: 'benchmark.define',
          id,
          name: draft.name,
          sport,
          protocol: newProtocol(choice, amount, row.exercise),
        });
      out.push({
        action: 'benchmark.attach',
        id,
        expectedRevision: b?.revision ?? 1,
        attemptId: draft.attemptId,
        source: {
          workoutId,
          exerciseId: row.exerciseId,
          ...(activity && {
            activityId: activity.id,
            lap: draft.lap,
            ...(draft.confirmed && { confirmedClimb: true as const }),
          }),
        },
        ...(activity && { sourceRevision: source?.revision }),
      });
    }
    return out;
  }
  function control(index?: number) {
    const row = rows[index === undefined ? 0 : index + 1]!;
    const { key, link, draft, choice, b, p, metric, amount } = state(row);
    const exercise = row.exercise;
    const available = definitions.filter((d) => {
      const protocol = d.protocols.at(-1)!;
      return (
        d.sport === sport &&
        (exercise
          ? protocol.metric === 'firstSet' && matchesStrengthTarget(exercise, protocol.target)
          : protocol.metric !== 'firstSet')
      );
    });
    const first = exercise ? 'firstSet' : sport === 'cycling' ? 'averagePower' : 'climbTime';
    const update = (patch: Partial<Draft>) => {
      const entry: Draft = draft ?? {
        choice,
        name: exercise?.name || activity?.title || '',
        newId: requestId(),
        attemptId: requestId(),
        lap: link?.source.lap,
        confirmed: link?.source.confirmedClimb,
      };
      setEdits((current) => ({ ...current, [key]: { ...entry, ...patch } }));
    };
    const choose = (value: string) =>
      update({
        choice: value,
        amount: undefined,
        confirmed: false,
        name: value === 'averagePower' ? 'Indoor power' : exercise?.name || activity?.title || '',
      });
    const lap = draft ? draft.lap : link?.source.lap;
    const caption = p
      ? protocolCaption(p)
      : metric === 'averagePower'
        ? 'Average power (W) · Higher is better'
        : metric === 'climbTime'
          ? 'Elapsed time (s) · Lower is better'
          : 'First performed set at the same load';
    return (
      <section className="benchmark-editor">
        <label className="benchmark-toggle">
          <Target size={18} aria-hidden="true" />
          <span>
            <strong>Track as benchmark</strong>
            <small>Compare this {exercise ? 'exercise' : 'effort'} with earlier attempts.</small>
          </span>
          <Switch
            aria-label={'Track as benchmark' + (exercise ? ' · Exercise ' + (index! + 1) : '')}
            checked={!!choice}
            onCheckedChange={(v) =>
              choose(v ? (available.length === 1 ? available[0]!.id : first) : '')
            }
          />
        </label>
        {!!choice && (
          <>
            <div className="benchmark-fields">
              <Field label="Benchmark">
                <NativeSelect value={choice} onChange={(e) => choose(e.target.value)}>
                  {available.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                  {exercise ? (
                    <option value="firstSet">New strength or timed test</option>
                  ) : (
                    <>
                      {sport === 'cycling' && <option value="averagePower">New power test</option>}
                      <option value="climbTime">New repeat climb</option>
                    </>
                  )}
                </NativeSelect>
              </Field>
              {metric === 'averagePower' && (
                <Field label="Effort duration">
                  <NativeSelect
                    value={amount}
                    onChange={(e) => update({ amount: Number(e.target.value) })}
                  >
                    {[...new Set([60, 300, 600, 900, 1200, 1800, 3600, amount])]
                      .sort((a, b) => a - b)
                      .map((n) => (
                        <option key={n} value={n}>
                          {n % 60 === 0 ? n / 60 + ' min' : clock(n)} elapsed
                        </option>
                      ))}
                  </NativeSelect>
                </Field>
              )}
              {metric === 'climbTime' && (
                <Field label="Climb distance · m">
                  <Input
                    type="number"
                    min={1}
                    required
                    value={amount || ''}
                    onChange={(e) => update({ amount: Number(e.target.value) })}
                  />
                </Field>
              )}
              {!b && (
                <Field label="Benchmark name">
                  <Input
                    required
                    maxLength={100}
                    value={draft?.name ?? ''}
                    onChange={(e) => update({ name: e.target.value })}
                  />
                </Field>
              )}
              {source && (
                <Field label="Recorded effort">
                  <NativeSelect
                    value={lap ?? ''}
                    onChange={(e) => {
                      const lap = Number(e.target.value) || undefined;
                      const effort = source.efforts.find((x) => x.lap === (lap ?? null));
                      const selected =
                        metric === 'climbTime' ? effort?.distanceMeters : effort?.durationSeconds;
                      update({
                        lap,
                        confirmed: false,
                        ...(!b && selected && { amount: Math.round(selected) }),
                      });
                    }}
                  >
                    {lap && !source.efforts.some((x) => x.lap === lap) && (
                      <option value={lap}>Lap {lap} unavailable</option>
                    )}
                    {source.efforts.map((x) => (
                      <option key={x.lap ?? 0} value={x.lap ?? ''}>
                        {x.lap ? 'Lap ' + x.lap : 'Whole recording'} · {clock(x.durationSeconds)}
                        {x.averagePowerWatts != null ? ' · ' + x.averagePowerWatts + ' W' : ''}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              )}
            </div>
            {activity && metric === 'climbTime' && (
              <label className="checkbox-row">
                <Checkbox
                  checked={draft ? !!draft.confirmed : !!link?.source.confirmedClimb}
                  onCheckedChange={(v) => update({ confirmed: v === true })}
                />
                Same climb, start, finish and direction
              </label>
            )}
            <div className="benchmark-caption">
              <span>{caption}</span>
              {b && (
                <strong>
                  v{b.protocols.length} · <Latest key={b.id} benchmarkId={b.id} />
                </strong>
              )}
            </div>
            {b && link && choice === b.id && link.protocolVersion !== b.protocols.length && (
              <p role="status">
                This effort remains in v{link.protocolVersion}. New tests use v{b.protocols.length}.
              </p>
            )}
            {b && p && metricAmount(p) !== amount && (
              <p role="status">
                Saving starts protocol v{b.protocols.length + 1}. Earlier results stay with their
                original protocol.
              </p>
            )}
          </>
        )}
      </section>
    );
  }
  return { control, commands, dirty: !!Object.keys(edits).length };
}

export function RecordedBenchmark({ activity, linked }: { activity: Activity; linked?: Workout }) {
  const { data, read, disconnected } = useWorkspace();
  const b = data.benchmarks.find((x) => tracked(x, { activity, workoutId: linked?.id }));
  const [editing, setEditing] = useState(false);
  if (disconnected || activity.sportResolution === 'unresolved') return null;
  return (
    <div>
      {b && <BenchmarkHistory benchmark={b} workoutId={linked?.id} activityId={activity.id} />}
      {editing ? (
        <RecordedForm
          key={activity.id + read.receivedAt}
          activity={activity}
          linked={linked}
          close={() => setEditing(false)}
        />
      ) : (
        <Button variant="link" onClick={() => setEditing(true)}>
          <Target size={16} />
          {b ? 'Review recorded effort' : 'Track as benchmark'}
        </Button>
      )}
    </div>
  );
}
function RecordedForm({
  activity,
  linked,
  close,
}: {
  activity: Activity;
  linked?: Workout;
  close: () => void;
}) {
  const { request } = useWorkspace();
  const action = useAction();
  const [page, setPage] = useState<BenchmarkPage>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    request('training', 'benchmarks', { activityId: activity.id }).then(
      (p) => {
        if (active) setPage(p);
      },
      () => {
        if (active) fail(true);
      },
    );
    return () => {
      active = false;
    };
  }, [activity.id, request]);
  const draft = useBenchmarkDraft(activity.sport, linked?.id, [], activity, page?.source, true);
  return (
    <>
      {page ? (
        draft.control()
      ) : (
        <p role="status">
          {failed ? 'Could not read the recording. Close and try again.' : 'Reading efforts…'}
        </p>
      )}
      <ErrorMessage error={action.error} />
      <div className="dialog-actions">
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={!page || !draft.dirty || action.busy}
          onClick={() =>
            action.run(async () => {
              const commands = draft.commands();
              if (commands.length)
                await request('training', 'mutate', { commands, idempotencyKey: requestId() });
              close();
            })
          }
        >
          Save benchmark
        </Button>
      </div>
    </>
  );
}
