'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  Button,
  ErrorMessage,
  Field,
  Input,
  PageHeader,
  SubmitButton,
  Textarea,
  distance,
  requestId,
  startOfWeek,
  useAction,
  useDraftNavigation,
  useWorkspace,
  type PluginPageProps,
} from '@athlete-panel/ui';
import type {
  RaceAnalysis,
  RacePastEffortsToCopy,
  RacePlan,
  RacePlanCopyCommand,
} from '@athlete-panel/contracts';
import { mutate } from '../training/public/client';
import { todayInTimeZone } from '../training/public/shared';
import { CopyFromRaceDialog } from './copy-from-race-dialog';
import { Fold } from './fold';
import { LastRaceLessons } from './last-race-lessons';
import { racesOnTheWay, weeksUntilRace } from './preparation-weeks';
import { NeedsReviewNotice } from './needs-review-notice';
import { racePlanCommand } from './race-plan-form';
import { copyNoticeText, partsInCommand, racesToCopyFrom, type RaceToCopyFrom } from './race-copy';
import { withAnalysisReload } from './use-analysis';
import { RaceCountdown } from './race-countdown';
import { writtenForEarlierCourse } from './race-review';

type CopyUndo =
  { changeId: string } | { raceId: string; copyIdempotencyKey: string; revision: number };

export function Preparation({
  race,
  course,
  data,
  request,
  reload,
  undoing,
  visible,
  roadRace,
  canStartReview,
  targetInput,
  onEditorChange,
  onReferenceChanged,
}: Pick<PluginPageProps, 'data' | 'request'> &
  Pick<RaceAnalysis, 'race' | 'course'> & {
    reload: () => Promise<unknown>;
    undoing: ReturnType<typeof useAction>;
    visible: boolean;
    roadRace: boolean;
    canStartReview: boolean;
    targetInput: RefObject<HTMLInputElement | null>;
    onEditorChange: (dirty: boolean, busy: boolean) => void;
    onReferenceChanged: (fromRevision: number, toRevision: number) => void;
  }) {
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState<{
    racePlan: RacePlan | undefined;
    rows: RacePlan['pacing'];
    courseId: string | null;
  } | null>(null);
  useLayoutEffect(() => {
    onEditorChange(draft !== null, action.busy);
    return () => onEditorChange(false, false);
  }, [draft, action.busy, onEditorChange]);
  const [formResets, setFormResets] = useState(0);
  const openingCopyDialog = useAction();
  const [copyDialog, setCopyDialog] = useState<RacePastEffortsToCopy | 'briefing' | null>(null);
  const efforts = copyDialog === 'briefing' ? null : copyDialog;
  const [copyNotice, setCopyNotice] = useState<{ text: string; undo: CopyUndo | null } | null>(
    null,
  );
  const busy = action.busy || undoing.busy || openingCopyDialog.busy;
  useDraftNavigation(() => draft !== null, busy);
  const savedPlan = data.racePlans.find((candidate) => candidate.eventId === race.id);
  const racePlan = draft ? draft.racePlan : savedPlan;
  const courseId = course?.id ?? null;
  const rows = draft ? draft.rows : (racePlan?.pacing ?? []);
  const courseChanged = draft !== null && draft.courseId !== courseId;
  const confirmCourse =
    canStartReview && !!savedPlan && writtenForEarlierCourse(savedPlan, courseId);
  const [pacingOpen, setPacingOpen] = useState(false);
  const units = data.profile?.units ?? 'metric';
  const { envelope, weekStartsOn } = useWorkspace();
  const today = todayInTimeZone(data.profile?.timezone);
  const weeks = weeksUntilRace(data, today, startOfWeek(today, weekStartsOn), race.date);
  const agentBridgeEnabled = envelope.plugins.some(
    (plugin) => plugin.id === 'agent-bridge' && plugin.enabled,
  );
  const undo = copyNotice?.undo;
  const undoCopy = (copyUndo: CopyUndo) =>
    undoing.run(
      async () => {
        if (!('copyIdempotencyKey' in copyUndo))
          return request('training', 'undo', {
            id: copyUndo.changeId,
            idempotencyKey: requestId(),
          });
        const result = await request('race-analysis', 'copy-from-race-undo', {
          raceId: copyUndo.raceId,
          copyIdempotencyKey: copyUndo.copyIdempotencyKey,
          idempotencyKey: requestId(),
        });
        onReferenceChanged(copyUndo.revision, result.revision);
        await reload();
      },
      () => setCopyNotice({ text: 'Copy undone.', undo: null }),
    );
  const readPastEffortsToCopy = () =>
    request('race-analysis', 'past-efforts-to-copy', { raceId: race.id });
  const copyFromRace = async (
    { command, pastEfforts }: { command: RacePlanCopyCommand | null; pastEfforts: boolean },
    source: RaceToCopyFrom,
  ) => {
    const copied = partsInCommand(command);
    if (!pastEfforts) {
      const { id: changeId } = await mutate(request, [command!]);
      setCopyNotice({
        text: copyNoticeText(copied, 0, 0, source.race.title),
        undo: changeId === null ? null : { changeId },
      });
      return;
    }
    if (!efforts) throw new Error('Reopen the copy dialog to choose past efforts.');
    const copyIdempotencyKey = requestId();
    const result = await request('race-analysis', 'copy-from-race', {
      raceId: race.id,
      sourceRaceId: source.race.id,
      expectedRevision: efforts.revision,
      expectedSourceRevision: source.pastEffortsRevision,
      idempotencyKey: copyIdempotencyKey,
      command,
    }).catch((error: unknown) => {
      throw withAnalysisReload(error, async () => {
        setCopyDialog(await readPastEffortsToCopy());
        return reload();
      });
    });
    onReferenceChanged(efforts.revision, result.revision);
    await reload();
    setCopyNotice({
      text: copyNoticeText(copied, result.referenceIds.length, result.skipped, source.race.title),
      undo: { raceId: race.id, copyIdempotencyKey, revision: result.revision },
    });
  };
  return (
    <div className="race-analysis" aria-busy={busy}>
      <PageHeader
        title="Preparation"
        actions={
          <>
            <Button
              variant="outline"
              disabled={busy || draft !== null}
              title={draft ? 'Save your changes first' : undefined}
              onClick={() =>
                void openingCopyDialog.run(async () => {
                  const choices = roadRace ? 'briefing' : await readPastEffortsToCopy();
                  if (visibleRef.current) setCopyDialog(choices);
                })
              }
            >
              Copy from another race
            </Button>
            {agentBridgeEnabled && (
              <Button asChild variant="outline">
                <a href={`/agent?race=${race.id}`}>Open Agent workspace</a>
              </Button>
            )}
          </>
        }
      />
      {copyNotice && (
        <div className="race-notice race-copy-notice" role="status">
          <span>{copyNotice.text}</span>
          {undo && (
            <Button
              variant="outline"
              size="sm"
              disabled={undoing.busy || draft !== null}
              onClick={() => void undoCopy(undo)}
            >
              Undo
            </Button>
          )}
        </div>
      )}
      <ErrorMessage error={undoing.error} />
      <ErrorMessage error={openingCopyDialog.error} />
      {copyDialog && (
        <CopyFromRaceDialog
          roadRace={roadRace}
          race={race}
          racePlan={savedPlan}
          courseId={courseId}
          sources={racesToCopyFrom(data.events, data.racePlans, efforts?.sources ?? [], race)}
          pastEffortsInRace={efforts?.pastEffortsInRace ?? 0}
          onCopy={copyFromRace}
          onClose={() => setCopyDialog(null)}
        />
      )}
      <NeedsReviewNotice
        confirmCourse={confirmCourse}
        racePlan={savedPlan}
        courseId={courseId}
        request={request}
        hasUnsavedChanges={draft !== null}
        busy={undoing.busy}
      >
        {confirmCourse
          ? `Check the plan ${course ? 'against ' + course.filename : 'without a course'}, then mark it as reviewed to start your race review.`
          : 'The course or your target changed after this strategy was written. Check that it still holds.'}
      </NeedsReviewNotice>
      {weeks.length > 0 && (
        <RaceCountdown
          weeks={weeks}
          today={today}
          raceDate={race.date}
          raceTitle={race.title}
          target={savedPlan?.target}
          racesOnTheWay={racesOnTheWay(data.events, race, today)}
        />
      )}
      <LastRaceLessons data={data} race={race} />
      <form
        key={`${racePlan?.revision ?? 0}-${formResets}`}
        className="race-form race-preparation-form"
        onChange={() => {
          setSaved(false);
          if (!draft) setDraft({ racePlan: savedPlan, rows, courseId });
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const command = racePlanCommand(
            new FormData(event.currentTarget),
            rows,
            racePlan,
            race.id,
            courseId,
          );
          if (!command) setDraft(null);
          else
            void action.run(
              () => mutate(request, [command]),
              () => {
                setSaved(true);
                setDraft(null);
                setCopyNotice(null);
              },
            );
        }}
      >
        <Field label="Target" hint="Only you set it.">
          <Input
            ref={targetInput}
            name="target"
            readOnly={busy}
            maxLength={120}
            defaultValue={racePlan?.target ?? ''}
            placeholder="Finish comfortably"
          />
        </Field>
        <Field label="Briefing">
          <Textarea
            name="briefing"
            readOnly={busy}
            rows={4}
            maxLength={4000}
            defaultValue={racePlan?.briefing ?? ''}
          />
        </Field>
        {racePlan?.startTime && roadRace && (
          <p className="race-hint">Start at {racePlan.startTime}.</p>
        )}
        {rows.length === 0 ? (
          <p className="race-hint">
            {roadRace ? 'No pace or passing times yet.' : 'No pacing sections yet.'}
            {agentBridgeEnabled &&
              (roadRace ? ' Your agent writes them.' : ' Your agent writes them from the course.')}
          </p>
        ) : (
          <div className="race-folds">
            <Fold
              title="Pacing by section"
              meta={`${rows.length} section${rows.length === 1 ? '' : 's'}`}
              open={pacingOpen}
              onToggle={setPacingOpen}
            >
              <fieldset className="race-pacing">
                <legend className="sr-only">Effort for each section</legend>
                {rows.map((row) => (
                  <Field
                    key={row.fromMeters}
                    label={`${row.name ? `${row.name} · ` : ''}${distance(row.fromMeters, units)}–${distance(row.toMeters, units)}`}
                  >
                    <Input
                      name="effort"
                      readOnly={busy}
                      maxLength={120}
                      defaultValue={row.effort}
                    />
                  </Field>
                ))}
              </fieldset>
            </Fold>
          </div>
        )}
        <ErrorMessage error={action.error} />
        <div className="race-save-bar">
          <span role="status">{saved ? 'Preparation saved.' : ''}</span>
          {draft && (draft.racePlan?.revision !== savedPlan?.revision || courseChanged) && (
            <>
              <span>
                {draft.racePlan?.revision !== savedPlan?.revision
                  ? 'The saved plan has changed. Your draft is retained; choose Use saved plan to start again from the latest values.'
                  : 'The course changed. Your draft is retained; choose Use saved plan to start again from the saved plan.'}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDraft(null);
                  setFormResets((resets) => resets + 1);
                  action.setError(null);
                }}
              >
                Use saved plan
              </Button>
            </>
          )}
          <SubmitButton busy={action.busy} disabled={undoing.busy || courseChanged}>
            Save preparation
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}
