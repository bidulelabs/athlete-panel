'use client';
import { useEffect, useState } from 'react';
import { DetailRow } from '../training/public/client';
import { Link2 } from 'lucide-react';
import {
  activityProviderLabel,
  type Activity,
  type OperationOutput,
  type Workout,
} from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  Input,
  Modal,
  NativeSelect,
  distance,
  duration,
  requestId,
  useAction,
  useWorkspace,
  type ExtensionSelection,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { ActivityMetrics } from './activity-metrics';

type Sources = OperationOutput<'activity-records', 'ride-sources'>;
type Choice = Sources['choices'][number];
const ref = (r: Workout | Activity) => ({ id: r.id, expectedRevision: r.revision });
const labels = {
  linked: 'Linked',
  suggested: 'Suggested',
  available: 'Other ride',
  separate: 'Kept separate',
};
function Original({ a }: { a: Activity }) {
  const { data } = useWorkspace();
  return (
    <div className="ride-source">
      <strong>{activityProviderLabel(a.provider)}</strong>
      <p>{a.title}</p>
      <time dateTime={a.startedAt}>
        {new Date(a.startedAt).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'medium',
          timeZone: data.profile?.timezone,
        })}
      </time>
      <p>{a.durationSeconds == null ? 'Duration unknown' : duration(a.durationSeconds)}</p>
      {a.distanceMeters != null && <p>{distance(a.distanceMeters, data.profile?.units)}</p>}
      {a.averagePowerWatts != null && <p>{a.averagePowerWatts} W avg</p>}
      {a.averageHeartRateBpm != null && <p>{a.averageHeartRateBpm} bpm avg</p>}
      {a.trainingStressScore != null && <p>{a.trainingStressScore} TSS</p>}
    </div>
  );
}
function SourceDetails({ a }: { a: Activity }) {
  const { data } = useWorkspace();
  return (
    <details>
      <summary>View {activityProviderLabel(a.provider)} recording</summary>
      <ActivityMetrics activity={a} units={data.profile?.units} timeZone={data.profile?.timezone} />
    </details>
  );
}
function Contributions({
  trainer,
  garmin,
  linked,
}: {
  trainer: Activity;
  garmin: Activity;
  linked: boolean;
}) {
  const values = [
    ['duration', 'durationSeconds'],
    ['distance', 'distanceMeters'],
    ['power', 'averagePowerWatts'],
    ['heart rate', 'averageHeartRateBpm'],
    ['peak heart rate', 'maxHeartRateBpm'],
    ['ascent', 'elevationMeters'],
    ['descent', 'elevationLossMeters'],
    ['TSS', 'trainingStressScore'],
    ['normalized power', 'normalizedPowerWatts'],
    ['intensity factor', 'intensityFactor'],
  ] as const;
  return (
    <section className="ride-facts">
      <strong>{linked ? 'Counted once' : 'Combined ride preview'}</strong>
      {[trainer, garmin].map((a) => {
        const metrics = values
          .filter(([, key]) => a[key] != null && (a === trainer || trainer[key] == null))
          .map(([label]) => label);
        return metrics.length ? (
          <p key={a.id}>
            <b>{activityProviderLabel(a.provider)}</b> · {metrics.join(', ')}
          </p>
        ) : null;
      })}
    </section>
  );
}
function LinkedActions({
  choice,
  busy,
  save,
}: {
  choice: Choice;
  busy: boolean;
  save: (action: 'remove-trainer' | 'remove-garmin') => void;
}) {
  return (
    <>
      {choice.original && (
        <strong>
          Linked automatically · {choice.original === 'trainer' ? 'Trainer' : 'Garmin'} was linked
          first
        </strong>
      )}
      <p>Unlink one source to keep the other on this workout. Both rides will count separately.</p>
      <div className="dialog-actions">
        <Button variant="outline" disabled={busy} onClick={() => save('remove-garmin')}>
          {choice.original === 'trainer' ? 'Undo automatic link' : 'Unlink Garmin'}
        </Button>
        <Button
          variant="outline"
          disabled={busy || !choice.canKeepGarmin}
          onClick={() => save('remove-trainer')}
        >
          {choice.original === 'garmin' ? 'Undo automatic link' : 'Unlink Trainer'}
        </Button>
      </div>
      {!choice.canKeepGarmin && (
        <p>
          Garmin cannot be the only source. Check the workout sport and other linked recordings.
        </p>
      )}
    </>
  );
}

function Compare({
  workout,
  primary,
  choice,
  close,
}: {
  workout: Workout;
  primary: Activity;
  choice: Choice;
  close: () => void;
}) {
  const { request } = useWorkspace();
  const [trainer, garmin] =
    primary.provider === 'trainer' ? [primary, choice.activity] : [choice.activity, primary];
  const action = useAction();
  function save(decision: 'combine' | 'keep-separate' | 'remove-trainer' | 'remove-garmin') {
    void action.run(
      () =>
        request('activity-records', 'change-ride-sources', {
          workout: ref(workout),
          trainer: ref(trainer),
          garmin: ref(garmin),
          expectedState: choice.state,
          action: decision,
          idempotencyKey: requestId(),
        }),
      close,
    );
  }
  const linked = choice.state === 'linked';
  return (
    <>
      <div className="ride-comparison">
        <Original a={trainer} />
        <Original a={garmin} />
      </div>
      <SourceDetails a={trainer} />
      <SourceDetails a={garmin} />
      {choice.conflict ? (
        <p role="alert">{choice.conflict}</p>
      ) : (
        <>
          <Contributions trainer={trainer} garmin={garmin} linked={linked} />
          {linked ? (
            <LinkedActions choice={choice} busy={action.busy} save={save} />
          ) : (
            <>
              {choice.state !== 'suggested' && (
                <p>Check that these recordings are from the same ride before linking.</p>
              )}
              <div className="dialog-actions">
                <Button
                  variant="outline"
                  disabled={action.busy || choice.state === 'separate'}
                  onClick={() => save('keep-separate')}
                >
                  Keep separate
                </Button>
                <Button disabled={action.busy} onClick={() => save('combine')}>
                  Link both recordings
                </Button>
              </div>
            </>
          )}
        </>
      )}
      <ErrorMessage error={action.error} />
    </>
  );
}
function Review({ workout, close }: { workout: Workout; close: () => void }) {
  const { request, data } = useWorkspace();
  const [date, setDate] = useState('');
  const [result, setResult] = useState<Sources>();
  const [selected, select] = useState('');
  const [nonce, refresh] = useState(0);
  const [failed, fail] = useState(false);
  const { id, revision } = workout;
  useEffect(() => {
    let stale = false;
    setResult(undefined);
    fail(false);
    select('');
    request('activity-records', 'ride-sources', {
      workout: { id, expectedRevision: revision },
      ...(date ? { date } : {}),
    }).then(
      (r) => {
        if (!stale) setResult(r);
      },
      () => {
        if (!stale) fail(true);
      },
    );
    return () => {
      stale = true;
    };
  }, [request, id, revision, date, nonce]);
  const choice = result?.choices.find((c) => c.activity.id === selected) ?? result?.choices[0];
  return (
    <Modal
      className="record-page ride-recordings"
      back={close}
      title="Ride recordings"
      description={workout.title}
      open
      onClose={close}
    >
      <div className="ride-source-review">
        <label>
          Find recordings by date
          <Input
            type="date"
            value={date || result?.primary.localDate || ''}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        {failed ? (
          <p role="alert">Could not load the recordings.</p>
        ) : !result ? (
          <p role="status">Checking recordings…</p>
        ) : choice ? (
          <>
            <label>
              Second recording
              <NativeSelect value={choice.activity.id} onChange={(e) => select(e.target.value)}>
                {result.choices.map(({ activity: a, state }) => (
                  <option key={a.id} value={a.id}>
                    {labels[state]} · {a.title} ·{' '}
                    {new Date(a.startedAt).toLocaleTimeString(undefined, {
                      timeZone: data.profile?.timezone,
                      timeStyle: 'short',
                    })}{' '}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <Compare
              key={choice.activity.id}
              primary={result.primary}
              choice={choice}
              workout={workout}
              close={close}
            />
          </>
        ) : (
          <>
            <SourceDetails a={result.primary} />
            <p>No second recording found. Choose another date or refresh after the next sync.</p>
          </>
        )}
        <Button variant="ghost" onClick={() => refresh((n) => n + 1)}>
          Refresh recordings
        </Button>
      </div>
    </Modal>
  );
}
export function RideSourcesAction({
  data,
  selection,
}: PluginPageProps & { selection?: ExtensionSelection }) {
  const workout =
    selection?.kind === 'workout' ? data.workouts.find((w) => w.id === selection.id) : undefined;
  return <RideRecordings workout={workout} />;
}
export function RideRecordings({ workout, disabled }: { workout?: Workout; disabled?: boolean }) {
  const { publicDemo, disconnected } = useWorkspace();
  const [open, setOpen] = useState(false);
  if (
    publicDemo ||
    !workout?.completion?.activityId ||
    workout.sport !== 'cycling' ||
    !['garmin', 'trainer'].includes(workout.completion.source)
  )
    return null;
  return (
    <>
      <DetailRow
        icon={Link2}
        label="Ride recordings"
        detail="Review possible watch overlap"
        disabled={disabled || disconnected}
        onClick={() => setOpen(true)}
      />
      {open && <Review workout={workout} close={() => setOpen(false)} />}
    </>
  );
}
