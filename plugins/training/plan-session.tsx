import { sportSelectionLabel, type Workout } from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  SportIcon,
  duration,
  distance,
  elevation,
  markdownToPlainText,
  useAction,
  useConfirm,
  useWorkspace,
} from '@athlete-panel/ui';
import { CircleCheck, CircleDashed, Copy, Edit3, Moon } from 'lucide-react';
import { mutate } from './editors';
import { InspectorCompletion, useInspectorCompletion } from './inspector-completion';
import { WorkoutPrescription } from './prescription';

export function SessionIcon({ workout: w }: { workout: Workout }) {
  return w.kind === 'rest' ? <Moon size={16} /> : <SportIcon sport={w.sport} size={16} />;
}

export function SessionStatus({ workout: w }: { workout: Workout }) {
  const status = w.completion?.status ?? (w.kind === 'rest' ? 'rest' : 'planned');
  return (
    <span className="session-state" data-status={status}>
      {status === 'completed' ? <CircleCheck size={14} /> : <CircleDashed size={14} />}
      {status}
    </span>
  );
}

export function SessionStats({ workout: w }: { workout: Workout }) {
  const { data } = useWorkspace();
  const units = data.profile?.units;
  if (w.kind === 'rest') return null;
  const actual = w.completion?.status === 'partial' ? w.completion : null;
  return (
    <>
      {[
        actual
          ? `${actual.durationSeconds == null ? 'Unknown' : duration(actual.durationSeconds)} recorded · ${w.durationSeconds == null ? 'Unknown' : duration(w.durationSeconds)} planned`
          : w.durationSeconds != null && duration(w.durationSeconds),
        w.distanceMeters != null && distance(w.distanceMeters, units),
        w.plannedElevationGainMeters != null &&
          `+${elevation(w.plannedElevationGainMeters, units)}`,
        w.exercises?.length
          ? `${w.exercises.length} ${w.exercises.length === 1 ? 'exercise' : 'exercises'}`
          : null,
      ]
        .filter(Boolean)
        .join(' · ') || 'Duration not set'}
    </>
  );
}

function IntervalBars({ workout }: { workout: Workout }) {
  // Use proportional time only for timed sessions. Mixed prescriptions show
  // sequence, with full distances, lap endings and repeats in the text below.
  const count = workout.steps.reduce(
    (total, s) => total + (s.kind === 'repeat' ? s.times * s.steps.length : 1),
    0,
  );
  if (!count || count > 120) return null;
  const steps = workout.steps.flatMap((step) =>
    step.kind === 'repeat' ? Array.from({ length: step.times }, () => step.steps).flat() : [step],
  );
  const timed = steps.every((step) => step.durationSeconds != null);
  return (
    <div className="session-intervals" aria-hidden="true">
      {steps.map((step, i) => (
        <span
          key={i}
          data-kind={step.kind}
          style={{ flex: timed ? (step.durationSeconds ?? 1) : 1 }}
        />
      ))}
    </div>
  );
}

export type SessionEditor =
  | { kind: 'edit'; workout: Workout }
  | { kind: 'log'; workout: Workout; onSaved: ReturnType<typeof useInspectorCompletion>['onSaved'] }
  | { kind: 'add'; day: number };

export function SessionFocus({
  workout: w,
  expanded,
  dated,
  onMove,
  onInspect,
  onEditor,
}: {
  workout: Workout;
  expanded: boolean;
  dated: boolean;
  onMove?: () => void;
  onInspect: () => void;
  onEditor: (editor: SessionEditor) => void;
}) {
  const { request, data } = useWorkspace();
  const confirm = useConfirm();
  const action = useAction();
  const logging = useInspectorCompletion(w, action.busy);
  const structure = w.steps.length > 0;
  return (
    <div className={expanded && structure ? 'season-split session-detail' : 'session-detail'}>
      <section>
        <div className="season-meta">
          <span>
            <SessionIcon workout={w} />
            {w.kind === 'rest' ? 'Rest day' : sportSelectionLabel(w)}
          </span>
          <SessionStatus workout={w} />
        </div>
        <h3>{w.title}</h3>
        <strong>
          <SessionStats workout={w} />
        </strong>
        {!expanded && <IntervalBars workout={w} />}
        {w.notes && <p>{markdownToPlainText(w.notes)}</p>}
        <div className="session-tools">
          <Button variant="outline" disabled={logging.draftLocked} onClick={onInspect}>
            View workout
          </Button>
          <Button
            variant="ghost"
            disabled={logging.draftLocked}
            onClick={() => onEditor({ kind: 'edit', workout: w })}
          >
            <Edit3 size={14} />
            Edit
          </Button>
          {onMove && (
            <Button variant="ghost" disabled={logging.writeLocked} onClick={onMove}>
              Move to day
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={logging.writeLocked}
            onClick={async () => {
              if (
                await confirm(
                  `Duplicate “${w.title}”? The copy will not include completion history.`,
                  'Duplicate workout',
                )
              )
                void action.run(() =>
                  mutate(request, [
                    {
                      action: 'workout.duplicate',
                      id: w.id,
                      expectedRevision: w.revision,
                      values: { title: `${w.title} (copy)`, schedule: w.schedule },
                    },
                  ]),
                );
            }}
          >
            <Copy size={14} />
            Duplicate
          </Button>
        </div>
        <ErrorMessage error={action.error} />
        {dated && w.kind !== 'rest' && (
          <InspectorCompletion
            state={logging}
            completed={!!w.completion}
            onLog={() => onEditor({ kind: 'log', workout: w, onSaved: logging.onSaved })}
          />
        )}
      </section>
      {expanded && structure && (
        <section>
          <h2>Workout structure</h2>
          <IntervalBars workout={w} />
          <WorkoutPrescription steps={w.steps} units={data.profile?.units ?? 'metric'} />
        </section>
      )}
    </div>
  );
}
