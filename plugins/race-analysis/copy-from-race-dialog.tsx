'use client';

import { useState } from 'react';
import { Checkbox, Field, Modal, NativeSelect, dateLabel, useAction } from '@athlete-panel/ui';
import {
  referenceLimit,
  type RaceAnalysis,
  type RacePlan,
  type RacePlanCopyCommand,
} from '@athlete-panel/contracts';
import { DialogActions } from './race-day-dialogs';
import { nutritionIsWritten } from './race-plan-form';
import {
  briefingIsWritten,
  copyFromRaceCommand,
  count,
  partsToCopy,
  pastEffortsOffer,
  replacedByCopy,
  type PastEffortsOffer,
  type RaceCopyParts,
  type RaceToCopyFrom,
} from './race-copy';

type WantedParts = RaceCopyParts & { pastEfforts: boolean };
const defaultParts: WantedParts = { foodPlan: true, briefing: false, pastEfforts: false };

function pastEffortsSummary(
  choice: PastEffortsOffer,
  raceTitle: string,
  pastEffortsInRace: number,
) {
  switch (choice.kind) {
    case 'no-efforts':
      return 'This race has no past effort.';
    case 'already-in-race':
      return `${raceTitle} already has the same ${choice.skipped === 1 ? 'file' : 'files'}.`;
    case 'over-limit':
      return `${raceTitle} has ${pastEffortsInRace} of ${referenceLimit} past efforts. Copying ${choice.toCopy} more would pass the limit: remove some first.`;
    case 'available':
      return `${count(choice.toCopy, 'past effort')}${choice.skipped > 0 ? ` · ${choice.skipped} already in ${raceTitle}, skipped` : ''}. They use the same stored files and count in the estimate of ${raceTitle}.`;
  }
}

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
  race,
  roadRace,
  sources,
  source,
  parts,
  pastEffortsInRace,
  busy,
  onSourceChange,
  onWantedChange,
}: {
  race: RaceAnalysis['race'];
  roadRace: boolean;
  sources: readonly RaceToCopyFrom[];
  source: RaceToCopyFrom;
  parts: WantedParts;
  pastEffortsInRace: number;
  busy: boolean;
  onSourceChange: (sourceId: string) => void;
  onWantedChange: (change: Partial<WantedParts>) => void;
}) {
  const { racePlan } = source;
  const foodPlan = racePlan && nutritionIsWritten(racePlan.nutrition) ? racePlan.nutrition : null;
  const briefing = racePlan && briefingIsWritten(racePlan) ? racePlan : null;
  const offer = pastEffortsOffer(source.pastEffortCounts, pastEffortsInRace);
  return (
    <>
      <Field
        label="Copy from"
        hint={
          roadRace
            ? 'Races with a briefing, nearest first.'
            : 'Races with a food plan, a briefing or past efforts, nearest first.'
        }
      >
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
        {!roadRace && (
          <PartRow
            title="Food plan"
            summary={foodPlan ? foodPlanSummary(foodPlan) : 'This race has no food plan.'}
            checked={parts.foodPlan}
            disabled={busy || !foodPlan}
            onChange={(foodPlan) => onWantedChange({ foodPlan })}
          />
        )}
        <PartRow
          title="Briefing"
          summary={
            briefing
              ? 'Race text: copy it only if it still fits this race.'
              : 'This race has no briefing.'
          }
          checked={parts.briefing}
          disabled={busy || !briefing}
          onChange={(briefing) => onWantedChange({ briefing })}
        />
        {!roadRace && (
          <PartRow
            title="Past efforts used for the estimate"
            summary={pastEffortsSummary(offer, race.title, pastEffortsInRace)}
            checked={parts.pastEfforts}
            disabled={busy || offer.kind !== 'available'}
            onChange={(wantsPastEfforts) => onWantedChange({ pastEfforts: wantsPastEfforts })}
          />
        )}
      </fieldset>
    </>
  );
}

export function CopyFromRaceDialog({
  race,
  roadRace,
  racePlan,
  courseId,
  sources: candidates,
  pastEffortsInRace,
  onCopy,
  onClose,
}: {
  race: RaceAnalysis['race'];
  roadRace: boolean;
  racePlan: RacePlan | undefined;
  courseId: string | null;
  sources: readonly RaceToCopyFrom[];
  pastEffortsInRace: number;
  onCopy: (
    copy: { command: RacePlanCopyCommand | null; pastEfforts: boolean },
    source: RaceToCopyFrom,
  ) => Promise<unknown>;
  onClose: () => void;
}) {
  const action = useAction();
  const sources = roadRace
    ? candidates.filter(({ racePlan }) => racePlan && briefingIsWritten(racePlan))
    : candidates;
  const [sourceId, setSourceId] = useState<string>();
  const [wanted, setWanted] = useState(defaultParts);
  const source = sources.find((candidate) => candidate.race.id === sourceId) ?? sources[0];
  const parts = partsToCopy(
    source,
    roadRace ? { foodPlan: false, briefing: wanted.briefing, pastEfforts: false } : wanted,
    pastEffortsInRace,
  );
  const command =
    source?.racePlan && (parts.foodPlan || parts.briefing)
      ? copyFromRaceCommand(source.racePlan, parts, racePlan, race.id, courseId)
      : null;
  const changesAnything = command !== null || parts.pastEfforts;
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
          if (changesAnything && source)
            void action.run(
              () => onCopy({ command, pastEfforts: parts.pastEfforts }, source),
              onClose,
            );
        }}
      >
        {source ? (
          <>
            <CopyChoices
              race={race}
              roadRace={roadRace}
              sources={sources}
              source={source}
              parts={parts}
              pastEffortsInRace={pastEffortsInRace}
              busy={action.busy}
              onSourceChange={(chosenId) => {
                setSourceId(chosenId);
                setWanted(defaultParts);
              }}
              onWantedChange={(change) => setWanted((current) => ({ ...current, ...change }))}
            />
            {roadRace ? (
              <p className="race-hint">Only the briefing can be copied into a road race.</p>
            ) : (
              <p className="race-hint">
                Not copied: course and aid stations, pacing by section, start time and finish
                cutoff, target, effort and weather. They belong to this race.
              </p>
            )}
            <CopyNote
              raceTitle={race.title}
              replacedFoodPlan={replaced.foodPlan}
              replacedBriefing={replaced.briefing}
              changesAnything={changesAnything}
              choseAnything={parts.foodPlan || parts.briefing || parts.pastEfforts}
            />
          </>
        ) : (
          <div className="race-data-notice" role="note">
            <strong>Nothing to copy yet</strong>
            {roadRace ? (
              <p>Write a briefing on another race first.</p>
            ) : (
              <p>
                Write a food plan or a briefing, or add past efforts, on one race first. Then you
                can start the next race from it.
              </p>
            )}
          </div>
        )}
        <DialogActions
          action={action}
          onClose={onClose}
          submitLabel="Copy to this race"
          submitDisabled={!changesAnything}
        />
      </form>
    </Modal>
  );
}
