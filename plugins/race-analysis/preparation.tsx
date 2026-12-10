'use client';

import { useState, type ReactNode } from 'react';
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
import { pacingRows, racePlanCommand } from './race-plan-form';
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

type CopyUndo =
  | { changeId: string }
  | { changeId: string | null; raceId: string; referenceIds: string[]; revision: number };

export function Preparation({
  race,
  course,
  sections,
  revision,
  data,
  request,
  reload,
  undoing,
}: Pick<PluginPageProps, 'data' | 'request'> &
  Pick<RaceAnalysis, 'race' | 'course' | 'sections' | 'revision'> & {
    reload: () => Promise<unknown>;
    undoing: ReturnType<typeof useAction>;
  }) {
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState<{ racePlan: RacePlan | undefined } | null>(null);
  const openingCopyDialog = useAction();
  const [copyDialog, setCopyDialog] = useState<RacePastEffortsToCopy | null>(null);
  const [copyNotice, setCopyNotice] = useState<{ text: string; undo: CopyUndo | null } | null>(
    null,
  );
  const busy = action.busy || undoing.busy || openingCopyDialog.busy;
  const savedPlan = data.racePlans.find((candidate) => candidate.eventId === race.id);
  const racePlan = draft ? draft.racePlan : savedPlan;
  const courseId = course?.id ?? null;
  const rows = pacingRows(racePlan?.pacing ?? [], sections);
  const [openFolds, setOpenFolds] = useState({ pacing: rows.length === 0, notes: false });
  const writtenEfforts = rows.filter((row) => row.effort).length;
  const assumptionCount = racePlan?.assumptions.length ?? 0;
  const openQuestionCount = racePlan?.openQuestions.length ?? 0;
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
        if (!('referenceIds' in copyUndo))
          return request('training', 'undo', {
            id: copyUndo.changeId,
            idempotencyKey: requestId(),
          });
        await request('race-analysis', 'copy-from-race-undo', {
          raceId: copyUndo.raceId,
          expectedRevision: copyUndo.revision,
          idempotencyKey: requestId(),
          referenceIds: copyUndo.referenceIds,
          changeId: copyUndo.changeId,
        });
        await reload();
      },
      () => setCopyNotice({ text: 'Copy undone.', undo: null }),
    );
  const copyFromRace = async (
    { command, pastEfforts }: { command: RacePlanCopyCommand | null; pastEfforts: boolean },
    source: RaceToCopyFrom,
  ) => {
    const copied = partsInCommand(command);
    if (!pastEfforts) {
      const { id: changeId } = await mutate(request, [command!]);
      setCopyNotice({
        text: copyNoticeText(copied, 0, 0, source.race.title),
        undo: { changeId },
      });
      return;
    }
    const result = await request('race-analysis', 'copy-from-race', {
      raceId: race.id,
      sourceRaceId: source.race.id,
      expectedRevision: revision,
      idempotencyKey: requestId(),
      command,
    }).catch((error: unknown) => {
      throw withAnalysisReload(error, reload);
    });
    await reload();
    setCopyNotice({
      text: copyNoticeText(copied, result.referenceIds.length, result.skipped, source.race.title),
      undo: {
        changeId: result.changeId,
        raceId: race.id,
        referenceIds: result.referenceIds,
        revision: result.revision,
      },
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
                void openingCopyDialog.run(async () =>
                  setCopyDialog(
                    await request('race-analysis', 'past-efforts-to-copy', { raceId: race.id }),
                  ),
                )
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
        key={racePlan?.revision ?? 0}
        className="race-form race-preparation-form"
        onChange={() => {
          setSaved(false);
          if (!draft) setDraft({ racePlan: savedPlan });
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
        <div className="race-folds">
          <Fold
            title="Pacing by section"
            meta={
              rows.length === 0
                ? 'No course yet'
                : `${rows.length} section${rows.length === 1 ? '' : 's'} · ${writtenEfforts === rows.length ? 'all written' : writtenEfforts === 0 ? 'none written' : `${writtenEfforts} written`}`
            }
            open={openFolds.pacing}
            onToggle={(open) => setOpenFolds((folds) => ({ ...folds, pacing: open }))}
          >
            {rows.length === 0 ? (
              <p className="race-hint">
                Upload the course GPX in the Course tab to plan your effort section by section.
              </p>
            ) : (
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
            )}
          </Fold>
          <Fold
            title="Assumptions and open questions"
            meta={
              assumptionCount + openQuestionCount === 0
                ? 'Nothing written'
                : `${assumptionCount} assumption${assumptionCount === 1 ? '' : 's'} · ${openQuestionCount} open question${openQuestionCount === 1 ? '' : 's'}`
            }
            open={openFolds.notes}
            onToggle={(open) => setOpenFolds((folds) => ({ ...folds, notes: open }))}
          >
            <Field label="Assumptions" hint="One per line.">
              <Textarea
                name="assumptions"
                readOnly={busy}
                rows={3}
                defaultValue={racePlan?.assumptions.join('\n') ?? ''}
              />
            </Field>
            <Field label="Open questions" hint="One per line.">
              <Textarea
                name="openQuestions"
                readOnly={busy}
                rows={3}
                defaultValue={racePlan?.openQuestions.join('\n') ?? ''}
              />
            </Field>
          </Fold>
        </div>
        <ErrorMessage error={action.error} />
        <div className="race-save-bar">
          <span role="status">{saved ? 'Preparation saved.' : ''}</span>
          {draft && draft.racePlan?.revision !== savedPlan?.revision && (
            <>
              <span>
                The saved plan has changed. Your draft is retained; choose Use saved plan to start
                again from the latest values.
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDraft(null);
                  action.setError(null);
                }}
              >
                Use saved plan
              </Button>
            </>
          )}
          <SubmitButton busy={action.busy} disabled={undoing.busy}>
            Save preparation
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}
