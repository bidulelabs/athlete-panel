'use client';
import { useEffect, useState } from 'react';
import {
  objectiveValuesSchema,
  type BenchmarkAttempt,
  type ObjectivePage,
  type ObjectiveQuery,
  type ObjectiveSource,
  type Period,
  type PhaseObjective,
} from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  Field,
  Input,
  NativeSelect,
  Modal,
  Textarea,
  SubmitButton,
  requestId,
  useAction,
  useWorkspace,
  dateLabel,
} from '@athlete-panel/ui';
import { mutate } from './editors';
import { protocolLabel } from './benchmark-results';
import { objectiveNumber } from './objective-view';

function SourcePicker({
  page,
  source,
  onChange,
}: {
  page: ObjectivePage;
  source: ObjectiveSource | null;
  onChange: (s: ObjectiveSource | null) => void;
}) {
  const { data, request } = useWorkspace();
  const [choice, choose] = useState(source ? 'keep' : '');
  const [attempts, setAttempts] = useState<BenchmarkAttempt[]>();
  const [failed, fail] = useState(false);
  const action = useAction();
  const benchmark = data.benchmarks.find((b) => b.id === choice);
  const workouts = data.workouts
    .filter((w) => w.completion?.status === 'completed')
    .sort((a, b) => b.completion!.performedDate.localeCompare(a.completion!.performedDate));
  useEffect(() => {
    if (!benchmark) return;
    let active = true;
    request('training', 'benchmarks', { benchmarkId: benchmark.id }).then(
      (p) => {
        if (active) setAttempts(p.results?.attempts.filter((a) => a.eligible) ?? []);
      },
      () => {
        if (active) fail(true);
      },
    );
    return () => {
      active = false;
    };
  }, [request, benchmark]);
  function select(candidate: ObjectiveQuery['candidate']) {
    void action.run(async () => {
      const next = await request('training', 'objectives', { phaseId: page.phaseId, candidate });
      // Never rebase an open draft onto a newer phase or baseline without review.
      if (next.contextDigest !== page.contextDigest)
        throw new Error(
          'The phase or evidence changed. Close and reopen the editor to review the latest values.',
        );
      onChange(next.candidate!);
      choose('keep');
    });
  }
  return (
    <>
      <Field label="Supporting evidence">
        <NativeSelect
          value={choice}
          disabled={action.busy}
          onChange={(event) => {
            const key = event.target.value;
            choose(key);
            setAttempts(undefined);
            fail(false);
            if (!key) onChange(null);
            if (key.startsWith('workout:') || key.startsWith('feedback:'))
              select({ workoutId: key.split(':')[1]!, feedback: key.startsWith('feedback:') });
          }}
        >
          <option value="">No link</option>
          {source && <option value="keep">{source.title}</option>}
          {data.benchmarks.length > 0 && (
            <optgroup label="Benchmark">
              {data.benchmarks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </optgroup>
          )}
          {workouts.length > 0 && (
            <optgroup label="Completed workout">
              {workouts.map((w) => (
                <option key={w.id} value={'workout:' + w.id}>
                  {w.completion!.performedDate} · {w.title}
                </option>
              ))}
            </optgroup>
          )}
          {workouts.some((w) => w.completion!.feedback) && (
            <optgroup label="Workout feedback">
              {workouts
                .filter((w) => w.completion!.feedback)
                .map((w) => (
                  <option key={w.id} value={'feedback:' + w.id}>
                    {w.completion!.performedDate} · {w.title} · feedback
                  </option>
                ))}
            </optgroup>
          )}
        </NativeSelect>
      </Field>
      {source && choice === 'keep' && (
        <p>
          {source.title} · {source.date}
          {source.kind === 'workout' && source.feedback ? ' · Feedback' : ''}
        </p>
      )}
      {choice && choice !== 'keep' && (
        <Field label="Confirm source">
          <NativeSelect
            required
            value=""
            onChange={(e) => select({ benchmarkId: choice, attemptId: e.target.value })}
          >
            <option value="">
              {!benchmark
                ? 'Checking workout…'
                : failed
                  ? 'History unavailable'
                  : !attempts
                    ? 'Checking results…'
                    : attempts.length
                      ? 'Choose a measured result'
                      : 'No eligible result'}
            </option>
            {attempts?.map((a) => (
              <option key={a.ref.attemptId} value={a.ref.attemptId}>
                {a.date} · {a.value} {a.unit} · {a.coverage}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <ErrorMessage error={action.error} />
      {source?.kind === 'benchmark' && (
        <p>
          {protocolLabel(source.protocol)} · v{source.ref.protocolVersion} ·{' '}
          {objectiveNumber(source.value, source.protocol.unit)} · {source.protocol.direction} is
          better
        </p>
      )}
    </>
  );
}

function MeasureFields({
  original,
  source,
}: {
  original?: PhaseObjective;
  source: ObjectiveSource | null;
}) {
  const m = original?.measure;
  const old = m?.kind === 'measurable' ? m : undefined;
  const [kind, setKind] = useState(m?.kind ?? 'measurable');
  const [direction, setDirection] = useState(old?.direction ?? 'lower');
  const fixed = source?.kind === 'benchmark' ? source : null;
  return (
    <>
      {!fixed && (
        <Field label="Review method">
          <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="measurable">Measurable target</option>
            <option value="qualitative">Qualitative check</option>
          </NativeSelect>
        </Field>
      )}
      {!fixed && kind === 'qualitative' ? (
        <Field label="What to look for">
          <Textarea
            name="check"
            required
            maxLength={400}
            defaultValue={m?.kind === 'qualitative' ? m.check : ''}
          />
        </Field>
      ) : (
        <div className="form-grid">
          {!fixed && (
            <>
              <Field label="Unit">
                <NativeSelect name="unit" defaultValue={old?.unit ?? '%'}>
                  {['%', 's', 'W', 'reps', 'm', 'bpm', 'kg'].map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Direction">
                <NativeSelect
                  name="direction"
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as typeof direction)}
                >
                  <option value="lower">At most</option>
                  <option value="higher">At least</option>
                  <option value="range">Within range</option>
                </NativeSelect>
              </Field>
              <Field label="Baseline" hint="Leave blank until measured.">
                <Input
                  name="baseline"
                  type="number"
                  step="any"
                  min="0"
                  defaultValue={old?.baseline ?? ''}
                />
              </Field>
            </>
          )}
          <Field
            label={
              fixed
                ? 'Target (' + fixed.protocol.unit + ')'
                : direction === 'range'
                  ? 'Minimum'
                  : 'Target'
            }
          >
            <Input
              name="target"
              required
              type="number"
              step="any"
              min="0"
              defaultValue={old?.target ?? ''}
            />
          </Field>
          {!fixed && direction === 'range' && (
            <Field label="Maximum">
              <Input
                name="upper"
                required
                type="number"
                step="any"
                min="0"
                defaultValue={old?.upper ?? ''}
              />
            </Field>
          )}
        </div>
      )}
    </>
  );
}

export function ObjectiveEditor({
  phase,
  page,
  onClose,
}: {
  phase: Period;
  page: ObjectivePage;
  onClose: () => void;
}) {
  const { data, request } = useWorkspace();
  const active = page.objectives.find((r) => r.objective.status === 'active');
  const o = active?.objective;
  const [source, setSource] = useState(o?.source ?? null);
  const [race, setRace] = useState(o?.race ?? null);
  const [id] = useState(requestId);
  const [key] = useState(requestId);
  const action = useAction();
  const dateProps = { type: 'date', min: phase.startDate, max: phase.endDate };
  return (
    <Modal
      open
      onClose={onClose}
      title={o ? 'Revise objective' : 'Add objective'}
      description={
        phase.name + ' · ' + dateLabel(phase.startDate) + ' – ' + dateLabel(phase.endDate)
      }
    >
      <form
        className="dialog-body objective-form"
        onSubmit={(event) => {
          event.preventDefault();
          const f = new FormData(event.currentTarget);
          void action.run(async () => {
            const fixed = source?.kind === 'benchmark' ? source : null;
            const values = objectiveValuesSchema.safeParse({
              title: f.get('title'),
              startDate: f.get('startDate'),
              reviewFrom: f.get('reviewFrom') || f.get('reviewDate'),
              reviewDate: f.get('reviewDate'),
              method: f.get('method'),
              rationale: f.get('rationale'),
              source,
              race,
              measure: f.has('check')
                ? { kind: 'qualitative', check: f.get('check') }
                : {
                    kind: 'measurable',
                    unit: fixed?.protocol.unit ?? f.get('unit'),
                    direction: fixed?.protocol.direction ?? f.get('direction'),
                    target: Number(f.get('target')),
                    baseline:
                      fixed?.value ?? (f.get('baseline') ? Number(f.get('baseline')) : null),
                    ...(f.has('upper') && { upper: Number(f.get('upper')) }),
                  },
            });
            if (!values.success) throw new Error(values.error.issues[0]?.message);
            const common = {
              phaseId: phase.id,
              expectedPhaseRevision: page.phaseRevision,
              contextDigest: page.contextDigest,
              values: values.data,
            };
            await mutate(
              request,
              [
                o
                  ? {
                      ...common,
                      action: 'objective.revise',
                      id: o.id,
                      expectedRevision: o.revision,
                    }
                  : { ...common, action: 'objective.create', id },
              ],
              key,
            );
          }, onClose);
        }}
      >
        {active?.evidenceStatus === 'changed' && (
          <p role="status">
            Evidence changed. Select the current source or remove its link. Check the baseline and
            race date before saving.
          </p>
        )}
        <Field label="Objective">
          <Input
            name="title"
            autoFocus
            required
            maxLength={120}
            defaultValue={o?.title}
            placeholder="Hill repeat gap"
          />
        </Field>
        <SourcePicker page={page} source={source} onChange={setSource} />
        <MeasureFields original={o} source={source} />
        <Field label="Test protocol">
          <Textarea
            required
            name="method"
            maxLength={800}
            defaultValue={o?.method}
            placeholder="How will you check this change?"
          />
        </Field>
        <div className="form-grid">
          <Field label="First day">
            <Input
              {...dateProps}
              required
              name="startDate"
              defaultValue={o?.startDate ?? phase.startDate}
            />
          </Field>
          <Field label="Review date">
            <Input
              {...dateProps}
              required
              name="reviewDate"
              defaultValue={o?.reviewDate ?? phase.endDate}
            />
          </Field>
          <Field label="Review from" hint="Optional for a single day.">
            <Input
              {...dateProps}
              name="reviewFrom"
              defaultValue={o && o.reviewFrom !== o.reviewDate ? o.reviewFrom : ''}
            />
          </Field>
          <Field label="Related race">
            <NativeSelect
              value={race ? 'selected' : ''}
              onChange={(e) => {
                const event = data.events.find((r) => r.id === e.target.value);
                setRace(
                  event
                    ? {
                        eventId: event.id,
                        date: event.date,
                        revision: event.revision,
                        title: event.title,
                      }
                    : null,
                );
              }}
            >
              <option value="">No race</option>
              {race && <option value="selected">{race.title}</option>}
              {data.events
                .filter((e) => e.kind === 'race')
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title} · {e.date}
                  </option>
                ))}
            </NativeSelect>
          </Field>
        </div>
        {race && (
          <p>
            {race.title} · {race.date}
          </p>
        )}
        <Field label="Why this objective">
          <Textarea name="rationale" maxLength={800} defaultValue={o?.rationale} />
        </Field>
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton busy={action.busy}>Save objective</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}
