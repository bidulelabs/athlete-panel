'use client';
import { useState, type Ref, type ReactNode } from 'react';
import {
  activityProviderLabel,
  type Activity,
  type Attachment,
  type Completion,
} from '@athlete-panel/contracts';
import { BookOpen, ChevronRight, PenLine, Watch } from 'lucide-react';
import {
  Button,
  dateLabel,
  distance,
  elevation,
  MarkdownContent,
  sportLabel,
} from '@athlete-panel/ui';
import { AttachedFiles } from './file-viewer';
import { workoutDifference } from './comparison-change';
import { FeedbackSummary } from './completion-state';
import { ExercisePrescription } from './exercises';
import { InspectorPanel } from './inspector-panel';
import { strengthLogRows } from './strength-loads';
import {
  prescriptionDistance,
  prescriptionPreview,
  ridePhases,
  WorkoutPrescription,
} from './prescription';
import { recordTime, DetailPage, DetailRow, RecordHeader, RecordNumbers } from './record-detail';
import type { WorkoutReview } from './workout-review';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="record-fact">
      <span>{label}</span>
      <strong>{children}</strong>
    </div>
  );
}

export function WorkoutReviewPanel({
  closeActionsRef,
  historyEnabled,
  feedback,
  tools,
  ftp,
  logSet,
  onSelectExercise,
  attachments = [],
  workout,
  date,
  units,
  onClose,
  alwaysOverlay,
  deferResize,
  completion,
  activity,
  onActivity,
  onFeedback,
  plan,
  children,
  footer,
  early,
}: {
  closeActionsRef?: Ref<() => void>;
  historyEnabled?: boolean;
  feedback?: ReactNode;
  tools?: ReactNode;
  ftp?: number | null;
  onSelectExercise?: (id: string) => void;
  logSet?: (id: string, index?: number | 'repeat') => void;
  attachments?: Attachment[];
  workout: WorkoutReview;
  date: string | null;
  units: 'metric' | 'imperial';
  onClose: () => void;
  alwaysOverlay?: boolean;
  deferResize?: boolean;
  completion?: Completion | null;
  activity?: Activity;
  onActivity?: () => void;
  onFeedback?: () => void;
  plan?: { title: string; href: string };
  children?: ReactNode;
  footer?: ReactNode;
  early?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rest = workout.status === 'rest';
  const count = workout.exercises.length;
  const strength = count > 0;
  const indoorExercises = strength && workout.sportKey === 'fitness_equipment';
  const skip = completion?.status === 'skipped';
  const recorded = completion && !skip ? completion : null;
  const gain = activity ? activity.elevationMeters : recorded?.elevationGainMeters;
  const planned = workout.durationSeconds;
  const phases = ridePhases(workout.steps);
  const steps = workout.steps.length > 0;
  const preview = prescriptionPreview(workout.steps, units);
  const logged =
    strength && recorded
      ? strengthLogRows({ exercises: workout.exercises, completion: recorded }).filter(
          (r) => r.exercise && r.sets?.reps.length,
        ).length
      : 0;
  const link = recorded && recorded.source !== 'manual' ? recorded.source : null;
  const delta = recorded && workoutDifference(workout, recorded).seconds;
  const volume =
    workout.distanceMeters == null
      ? null
      : workout.sportKey === 'swimming' && units === 'metric'
        ? workout.distanceMeters + ' m'
        : workout.distanceMeters < 1000
          ? prescriptionDistance(workout.distanceMeters, units)
          : distance(workout.distanceMeters, units).replace(/\.0 /, ' ');
  const ascent = workout.elevationMeters;
  const hasPlan = !!(steps || workout.notes || plan || workout.location);
  const text = (
    <>
      {workout.location && <p>Training location · {workout.location}</p>}
      {workout.notes && (
        <section className="record-instructions">
          {!strength && !rest && <h3>Instructions</h3>}
          <MarkdownContent source={workout.notes} />
        </section>
      )}
      {plan && (
        <div className="inspector-plan">
          <a href={plan.href} aria-label={plan.title}>
            <span>
              Part of <span>{plan.title}</span>
            </span>
            <ChevronRight size={16} />
          </a>
        </div>
      )}
    </>
  );
  const schedule = steps && <WorkoutPrescription steps={workout.steps} units={units} ftp={ftp} />;
  const summary = recorded ? (
    <>
      <RecordNumbers
        items={[
          recorded.durationSeconds != null && ['Recorded', recordTime(recorded.durationSeconds)],
          indoorExercises && ['Exercises', String(count)],
          !indoorExercises &&
            activity?.averagePowerWatts != null && ['Avg power', activity.averagePowerWatts + ' W'],
          !indoorExercises &&
            recorded.distanceMeters != null && [
              'Distance',
              distance(recorded.distanceMeters, units),
            ],
          !indoorExercises && gain != null && ['Ascent', elevation(gain, units)],
          !indoorExercises &&
            activity?.averageHeartRateBpm != null &&
            activity?.averagePowerWatts != null &&
            recorded.distanceMeters == null && [
              'Avg HR',
              Math.round(activity.averageHeartRateBpm) + ' bpm',
            ],
        ]}
      />
      {planned != null &&
        (strength || delta == null ? (
          <Fact label="Planned time">{recordTime(planned)}</Fact>
        ) : (
          <Fact label={'Planned · ' + recordTime(planned)}>
            {delta === 0
              ? 'As planned'
              : recordTime(Math.abs(delta)) + (delta < 0 ? ' under' : ' over') + ' plan'}
          </Fact>
        ))}
      {!indoorExercises && volume && (
        <Fact label="Planned distance">{prescriptionDistance(workout.distanceMeters, units)}</Fact>
      )}
      {strength && (
        <div className="record-progress">
          <strong>
            {logged} of {count} exercises with sets
          </strong>
          <small>
            {count - logged > 0 && count - logged + ' without logged sets. '}Session{' '}
            {recorded.status}.
          </small>
        </div>
      )}
      {!link && <Fact label="Source">Logged manually</Fact>}
      {recorded.performedDate !== date && (
        <Fact label="Performed">
          {dateLabel(recorded.performedDate, { day: 'numeric', month: 'short', year: 'numeric' })}
        </Fact>
      )}
      {recorded.reason && <p className="record-copy">Reason · {recorded.reason}</p>}
      {recorded.feedback && (
        <p className="record-copy">
          <FeedbackSummary feedback={recorded.feedback} />
        </p>
      )}
    </>
  ) : rest ? (
    <h3>Rest day</h3>
  ) : (
    <>
      <RecordNumbers
        items={[
          volume != null && ['Distance', volume],
          ascent != null && ['Ascent', elevation(ascent, units)],
          planned != null && [
            phases
              ? 'Planned total'
              : strength || ascent != null || volume
                ? 'Planned'
                : 'Planned time',
            recordTime(planned),
          ],
          strength && ['Movements', String(count)],
          !volume &&
            !strength &&
            planned == null &&
            !!preview && ['Main set', preview.split(' · ')[0]!],
        ]}
      />
      {phases && <p className="record-phases">{phases}</p>}
      {steps && !phases && planned != null && preview && <p className="record-copy">{preview}</p>}
      {planned == null && steps && (
        <p className="record-copy">
          Total time unknown
          {workout.steps.some((s) => s.kind !== 'repeat' && s.endsOnLapButton) &&
            ' · Ends on lap button'}
        </p>
      )}
      {skip && (
        <div className="record-instructions">
          <h3>Skipped</h3>
          {completion.reason && <p>{completion.reason}</p>}
          {completion.notes && <MarkdownContent source={completion.notes} />}
          <p>No measurements or effort logged.</p>
        </div>
      )}
      {early && <p className="record-copy">Upcoming · Log only if performed early.</p>}
    </>
  );
  const planRow = hasPlan && (recorded || phases || skip) && (
    <DetailRow
      icon={BookOpen}
      label={phases ? 'Full ride plan' : 'Full plan'}
      detail={
        phases
          ? workout.steps.length + ' steps' + (plan ? ' · Instructions & parent plan' : '')
          : preview
            ? 'Main set ' + preview.replace(' · RPE', ' · Target RPE').replace(' / 10', '/10')
            : plan?.title
      }
      onClick={() => setOpen(true)}
    />
  );
  const split =
    !strength && !rest && (!!feedback || (!completion && !!(steps || workout.notes || plan)));
  const overview = (
    <>
      <div className="session-layout" data-paired={split}>
        <div className="session-summary">
          {summary}
          {!completion && !rest && <div className="inspector-actions session-tools">{tools}</div>}
          {planRow}
          {link && onActivity && (
            <DetailRow
              icon={Watch}
              label={activityProviderLabel(link)}
              detail={
                'Linked ' +
                (recorded?.linkMethod === 'automatic' ? 'automatically' : 'manually') +
                ' · Read-only'
              }
              onClick={onActivity}
            />
          )}
          {!completion && !split && text}
          {rest && <p className="record-copy">No sport or training volume scheduled.</p>}
          <AttachedFiles compact links={attachments.filter((l) => !l.exerciseId)} />
          {strength && recorded && onFeedback && (
            <DetailRow
              icon={PenLine}
              label="Session note"
              detail={recorded.notes || 'Add a note or rate effort'}
              onClick={onFeedback}
            />
          )}
        </div>
        {split &&
          (feedback || (
            <div className="session-prescription">
              {schedule}
              {!phases && text}
            </div>
          ))}
      </div>
      {strength && !completion && schedule}
    </>
  );
  return (
    <InspectorPanel
      onClose={onClose}
      alwaysOverlay={alwaysOverlay}
      deferResize={deferResize || open}
    >
      <RecordHeader
        closeActionsRef={closeActionsRef}
        key={recorded?.activityId ?? 'unlinked'}
        sport={workout.sport}
        label={rest ? 'Rest' : workout.sport}
        date={date}
        status={sportLabel(workout.status)}
        close={onClose}
        closeLabel="Close workout details"
      >
        {children}
      </RecordHeader>
      <h2>{workout.title}</h2>
      {!strength && overview}
      <ExercisePrescription
        overview={strength && overview}
        history={
          historyEnabled
            ? { workoutId: workout.id, date: completion?.performedDate ?? date }
            : undefined
        }
        onSelectExercise={onSelectExercise}
        logSet={logSet}
        attachments={attachments}
        exercises={workout.exercises}
        completion={completion}
        imperial={units === 'imperial'}
      />
      {open && (
        <DetailPage
          title={phases ? 'Full ride plan' : 'Full plan'}
          subtitle={workout.title}
          close={() => setOpen(false)}
        >
          {planned != null && (
            <RecordNumbers items={[[phases ? 'Planned total' : 'Planned', recordTime(planned)]]} />
          )}
          {phases && <p className="record-phases">{phases}</p>}
          {text}
          {steps && <WorkoutPrescription expanded steps={workout.steps} units={units} ftp={ftp} />}
        </DetailPage>
      )}
      {footer}
      {rest && (
        <div className="inspector-completion">
          <div className="completion-actions">
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
      {!date && !rest && (
        <div className="inspector-completion">
          <div className="completion-actions">
            <Button variant="outline" disabled>
              Schedule to log
            </Button>
          </div>
        </div>
      )}
    </InspectorPanel>
  );
}
