'use client';

import { useState } from 'react';
import { Checkbox, Field, Modal, NativeSelect, dateLabel, useAction } from '@athlete-panel/ui';
import type { CommandInput, RaceAnalysis, RacePlan } from '@athlete-panel/contracts';
import { DialogActions } from './race-day-dialogs';
import { nutritionIsWritten } from './race-plan-form';
import {
  briefingIsWritten,
  copyFromRaceCommand,
  replacedByCopy,
  type RaceCopyParts,
  type RaceToCopyFrom,
} from './race-copy';

const defaultParts: RaceCopyParts = { foodPlan: true, briefing: false };
const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`;

function foodPlanSummary({
  targets,
  schedule,
  cues,
  daysBefore,
  breakfast,
  recovery,
}: RacePlan['nutrition']) {
  const writtenTargets = Object.values(targets).filter((target) => target !== null).length;
  const notes = [
    daysBefore && 'days before',
    breakfast && 'breakfast',
    recovery && 'recovery',
  ].filter(Boolean);
  return [
    writtenTargets > 0 && count(writtenTargets, 'hourly target'),
    schedule.length > 0 && count(schedule.length, 'schedule row'),
    cues.length > 0 && count(cues.length, 'cue'),
    notes.length > 0 && `notes for ${notes.join(', ')}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function briefingSummary({ briefing, assumptions, openQuestions }: RacePlan) {
  return [
    briefing && 'briefing',
    assumptions.length > 0 && count(assumptions.length, 'assumption'),
    openQuestions.length > 0 && count(openQuestions.length, 'open question'),
  ]
    .filter(Boolean)
    .join(' · ');
}

function PartRow({
  title,
  summary,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  summary: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="race-copy-part">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <span>
        <strong>{title}</strong>
        <small>{summary}</small>
      </span>
    </label>
  );
}

function CopyNote({
  raceTitle,
  replacedFoodPlan,
  replacedBriefing,
  changesAnything,
  choseAnything,
}: {
  raceTitle: string;
  replacedFoodPlan: boolean;
  replacedBriefing: boolean;
  changesAnything: boolean;
  choseAnything: boolean;
}) {
  if (!choseAnything) return null;
  if (!changesAnything)
    return <p className="race-hint">{raceTitle} already has what you chose to copy.</p>;
  if (replacedFoodPlan || replacedBriefing)
    return (
      <div className="race-data-notice race-notice-danger" role="note">
        <strong>
          {raceTitle} already has{' '}
          {replacedFoodPlan && replacedBriefing
            ? 'a food plan and a briefing'
            : replacedFoodPlan
              ? 'a food plan'
              : 'a briefing'}
        </strong>
        <p>Copying replaces what is written there. Undo brings it back.</p>
      </div>
    );
  return (
    <p className="race-hint">
      Nothing in {raceTitle} is replaced. You can undo the copy right after.
    </p>
  );
}

function CopyChoices({
  sources,
  source,
  parts,
  busy,
  onSourceChange,
  onWantedChange,
}: {
  sources: readonly RaceToCopyFrom[];
  source: RaceToCopyFrom;
  parts: RaceCopyParts;
  busy: boolean;
  onSourceChange: (sourceId: string) => void;
  onWantedChange: (change: Partial<RaceCopyParts>) => void;
}) {
  const sourceHasFoodPlan = nutritionIsWritten(source.racePlan.nutrition);
  const sourceHasBriefing = briefingIsWritten(source.racePlan);
  return (
    <>
      <Field label="Copy from" hint="Races with a food plan or a briefing, nearest first.">
        <NativeSelect
          value={source.race.id}
          disabled={busy}
          onChange={(event) => onSourceChange(event.target.value)}
        >
          {sources.map(({ race: candidate }) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.title} ·{' '}
              {dateLabel(candidate.date, { day: 'numeric', month: 'short', year: 'numeric' })}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <fieldset className="race-dialog-group">
        <legend>What to copy</legend>
        <PartRow
          title="Food plan"
          summary={
            sourceHasFoodPlan
              ? foodPlanSummary(source.racePlan.nutrition)
              : 'This race has no food plan.'
          }
          checked={parts.foodPlan}
          disabled={busy || !sourceHasFoodPlan}
          onChange={(foodPlan) => onWantedChange({ foodPlan })}
        />
        <PartRow
          title="Briefing, assumptions and open questions"
          summary={
            sourceHasBriefing
              ? `${briefingSummary(source.racePlan)}. Race text: copy it only if it still fits this race.`
              : 'This race has no briefing, assumption or open question.'
          }
          checked={parts.briefing}
          disabled={busy || !sourceHasBriefing}
          onChange={(briefing) => onWantedChange({ briefing })}
        />
      </fieldset>
    </>
  );
}

export function CopyFromRaceDialog({
  race,
  racePlan,
  courseId,
  sources,
  onCopy,
  onClose,
}: {
  race: RaceAnalysis['race'];
  racePlan: RacePlan | undefined;
  courseId: string | null;
  sources: readonly RaceToCopyFrom[];
  onCopy: (command: CommandInput, source: RaceToCopyFrom, parts: RaceCopyParts) => Promise<unknown>;
  onClose: () => void;
}) {
  const action = useAction();
  const [sourceId, setSourceId] = useState<string>();
  const [wanted, setWanted] = useState(defaultParts);
  const source = sources.find((candidate) => candidate.race.id === sourceId) ?? sources[0];
  const sourceHasFoodPlan = source !== undefined && nutritionIsWritten(source.racePlan.nutrition);
  const sourceHasBriefing = source !== undefined && briefingIsWritten(source.racePlan);
  const parts = {
    foodPlan: sourceHasFoodPlan && wanted.foodPlan,
    briefing: sourceHasBriefing && wanted.briefing,
  };
  const command =
    source && (parts.foodPlan || parts.briefing)
      ? copyFromRaceCommand(source.racePlan, parts, racePlan, race.id, courseId)
      : null;
  const replaced = replacedByCopy(command, racePlan);
  return (
    <Modal
      open
      onClose={() => !action.busy && onClose()}
      title={`Copy into ${race.title}`}
      description="Fill this race from another one. You can change everything afterwards."
      className="race-dialog"
    >
      <form
        className="dialog-body race-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (command && source) void action.run(() => onCopy(command, source, parts), onClose);
        }}
      >
        {source ? (
          <>
            <CopyChoices
              sources={sources}
              source={source}
              parts={parts}
              busy={action.busy}
              onSourceChange={(chosenId) => {
                setSourceId(chosenId);
                setWanted(defaultParts);
              }}
              onWantedChange={(change) => setWanted((current) => ({ ...current, ...change }))}
            />
            <p className="race-hint">
              Not copied: course and aid stations, pacing by section, start time and finish cutoff,
              target, effort and weather. They belong to this race.
            </p>
            <CopyNote
              raceTitle={race.title}
              replacedFoodPlan={replaced.foodPlan}
              replacedBriefing={replaced.briefing}
              changesAnything={command !== null}
              choseAnything={parts.foodPlan || parts.briefing}
            />
          </>
        ) : (
          <div className="race-data-notice" role="note">
            <strong>Nothing to copy yet</strong>
            <p>
              Write a food plan or a briefing on one race first. Then you can start the next race
              from it.
            </p>
          </div>
        )}
        <DialogActions
          action={action}
          onClose={onClose}
          submitLabel="Copy to this race"
          submitDisabled={!command}
        />
      </form>
    </Modal>
  );
}
