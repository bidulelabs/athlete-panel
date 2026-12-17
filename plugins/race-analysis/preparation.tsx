'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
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
import { LastRaceLessons } from './last-race-lessons';
import { racesOnTheWay, weeksUntilRace } from './preparation-weeks';
import { NeedsReviewNotice } from './needs-review-notice';
import { racePlanCommand } from './race-plan-form';
import { copyNoticeText, partsInCommand, racesToCopyFrom, type RaceToCopyFrom } from './race-copy';
import { withAnalysisReload } from './use-analysis';
import { RaceCountdown } from './race-countdown';

function Fold({
  title,
  meta,
  open,
  onToggle,
  children,
}: {
  title: string;
  meta: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details
      className="race-fold"
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary>
        <span className="race-fold-title">{title}</span>
        <span className="race-fold-meta">{meta}</span>
        <ChevronDown aria-hidden="true" size={16} />
      </summary>
      <div className="race-fold-body">{children}</div>
    </details>
  );
}

type CopyUndo = { changeId: string } | { raceId: string; copyIdempotencyKey: string };

export function Preparation({
  race,
  course,
  data,
  request,
  reload,
  undoing,
  visible,
  onDirty,
}: Pick<PluginPageProps, 'data' | 'request'> &
  Pick<RaceAnalysis, 'race' | 'course'> & {
    reload: () => Promise<unknown>;
    undoing: ReturnType<typeof useAction>;
    visible: boolean;
    onDirty: (dirty: boolean) => void;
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
    onDirty(draft !== null);
    return () => onDirty(false);
  }, [draft, onDirty]);
  const [formResets, setFormResets] = useState(0);
  const openingCopyDialog = useAction();
  const [copyDialog, setCopyDialog] = useState<RacePastEffortsToCopy | null>(null);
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
        await request('race-analysis', 'copy-from-race-undo', {
          raceId: copyUndo.raceId,
          copyIdempotencyKey: copyUndo.copyIdempotencyKey,
          idempotencyKey: requestId(),
        });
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
    const copyIdempotencyKey = requestId();
    const result = await request('race-analysis', 'copy-from-race', {
      raceId: race.id,
      sourceRaceId: source.race.id,
      expectedRevision: copyDialog!.revision,
      expectedSourceRevision: source.pastEffortsRevision,
      idempotencyKey: copyIdempotencyKey,
      command,
    }).catch((error: unknown) => {
      throw withAnalysisReload(error, async () => {
        setCopyDialog(await readPastEffortsToCopy());
        return reload();
      });
    });
    await reload();
    setCopyNotice({
      text: copyNoticeText(copied, result.referenceIds.length, result.skipped, source.race.title),
      undo: { raceId: race.id, copyIdempotencyKey },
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
                  const pastEffortsToCopy = await readPastEffortsToCopy();
                  if (visibleRef.current) setCopyDialog(pastEffortsToCopy);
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
          race={race}
          racePlan={savedPlan}
          courseId={courseId}
          sources={racesToCopyFrom(data.events, data.racePlans, copyDialog.sources, race)}
          pastEffortsInRace={copyDialog.pastEffortsInRace}
          onCopy={copyFromRace}
          onClose={() => setCopyDialog(null)}
        />
      )}
      <NeedsReviewNotice
        racePlan={savedPlan}
        courseId={courseId}
        request={request}
        hasUnsavedChanges={draft !== null}
        busy={undoing.busy}
      >
        The course or your target changed after this strategy was written. Check that it still
        holds.
      </NeedsReviewNotice>
      {weeks.length > 0 && (
        <RaceCountdown
          weeks={weeks}
          today={today}
          raceDate={race.date}
          raceTitle={race.title}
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
        {rows.length === 0 ? (
          <p className="race-hint">
            No pacing sections yet.
            {agentBridgeEnabled && ' Your agent writes them from the course.'}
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
