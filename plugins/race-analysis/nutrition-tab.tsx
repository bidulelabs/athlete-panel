'use client';

import { useState } from 'react';
import { Target } from 'lucide-react';
import {
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  dateLabel,
  useAction,
  type PluginPageProps,
} from '@athlete-panel/ui';
import {
  emptyRaceNutrition,
  type NutritionPerHour,
  type NutritionProduct,
  type RaceAnalysis,
  type RacePlan,
} from '@athlete-panel/contracts';
import { mutate } from '../training/public/client';
import { hourlyIntake, nutrients, plannedText, profileAmountsText } from './nutrition';
import { PhaseTextDialog, SchedulePlanDialog, TargetsDialog } from './nutrition-dialogs';
import { DuringRaceCard } from './nutrition-schedule';
import { NeedsReviewNotice } from './needs-review-notice';
import { RehearsalsCard } from './rehearsal-list';
import { raceDayCommand } from './race-plan-form';

type RaceNutrition = RacePlan['nutrition'];
type PhaseField = 'daysBefore' | 'breakfast' | 'recovery';
type Editing = 'targets' | 'plan' | PhaseField;
type Intake = ReturnType<typeof hourlyIntake>;

const phases = [
  {
    field: 'daysBefore',
    title: 'Days before',
    hint: 'What you eat and drink in the days before the race.',
  },
  { field: 'breakfast', title: 'Breakfast', hint: 'Repeat a breakfast you already know.' },
  { field: 'recovery', title: 'Recovery', hint: 'What you eat and drink after the finish.' },
] as const;

function PhaseCard({
  phase,
  text,
  busy,
  onEdit,
}: {
  phase: (typeof phases)[number];
  text: string;
  busy: boolean;
  onEdit: () => void;
}) {
  return (
    <section className="race-estimate" aria-labelledby={`race-${phase.field}-title`}>
      <div className="race-section-heading">
        <div>
          <h2 id={`race-${phase.field}-title`}>{phase.title}</h2>
          <p className="race-hint">{phase.hint}</p>
        </div>
        <Button
          variant="outline"
          aria-label={`Edit ${phase.title.toLowerCase()}`}
          disabled={busy}
          onClick={onEdit}
        >
          Edit
        </Button>
      </div>
      <p className="race-nutrition-text">{text || 'Nothing written yet.'}</p>
    </section>
  );
}

function TargetsCard({
  targets,
  usual,
  goal,
  planned,
  busy,
  onEdit,
}: {
  targets: RaceNutrition['targets'];
  usual: NutritionPerHour | undefined;
  goal: NutritionPerHour | undefined;
  planned: Intake['perHour'] | null;
  busy: boolean;
  onEdit: () => void;
}) {
  const noTarget = nutrients.every(({ target }) => targets[target] === null);
  return (
    <section className="race-estimate" aria-labelledby="race-targets-title">
      <div className="race-section-heading">
        <h2 id="race-targets-title">Targets per hour</h2>
        {!noTarget && (
          <Button variant="outline" disabled={busy} onClick={onEdit}>
            Edit targets
          </Button>
        )}
      </div>
      {noTarget ? (
        <EmptyState
          icon={<Target size={25} />}
          title="No hourly targets yet"
          action={
            <Button disabled={busy} onClick={onEdit}>
              Set targets
            </Button>
          }
        >
          Carbohydrate, fluid and sodium per hour, as you agreed and tested them.{' '}
          {usual || goal ? (
            <>Set targets can start from what you take now or what you aim for.</>
          ) : (
            <>
              <a href="/settings">Open Settings</a>, then Nutrition, to say what you take now and
              what you aim for, and start from it.
            </>
          )}
        </EmptyState>
      ) : (
        <dl className="race-nutrition-targets">
          {nutrients.map(({ amount, target, label, unit }) => {
            const profileAmounts = profileAmountsText(usual?.[amount], goal?.[amount], unit);
            return (
              <div key={target}>
                <dt>{label}</dt>
                <dd>{targets[target] === null ? 'unknown' : `${targets[target]} ${unit}`}</dd>
                <dd>
                  {target === 'carbohydrateGramsPerHour' ? 'per hour moving' : 'per hour'}
                  {planned && `, ${plannedText(planned[amount], targets[target], unit)}`}
                </dd>
                {profileAmounts && <dd>{profileAmounts}</dd>}
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}

function NutritionPreferences({ preferences }: { preferences: string }) {
  return (
    <details className="race-disclosure">
      <summary>
        <span>Your preferences</span>
        <small>From Settings{preferences && ` · ${preferences.split('\n')[0]}`}</small>
      </summary>
      <div className="race-disclosure-body">
        <p className="race-nutrition-text">{preferences || 'No preferences in Settings yet.'}</p>
        <p className="race-hint">
          To change them, <a href="/settings?tab=nutrition">open Nutrition settings</a>.
        </p>
      </div>
    </details>
  );
}

function NutritionDialog({
  editing,
  nutrition,
  products,
  usual,
  goal,
  onSave,
  onClose,
}: {
  editing: Editing | null;
  nutrition: RaceNutrition;
  products: readonly NutritionProduct[];
  usual: NutritionPerHour | undefined;
  goal: NutritionPerHour | undefined;
  onSave: (changes: Partial<RaceNutrition>) => Promise<unknown>;
  onClose: () => void;
}) {
  const editedPhase = phases.find((phase) => phase.field === editing);
  return (
    <>
      {editing === 'targets' && (
        <TargetsDialog
          targets={nutrition.targets}
          usual={usual}
          goal={goal}
          onSave={(targets) => onSave({ targets })}
          onClose={onClose}
        />
      )}
      {editing === 'plan' && (
        <SchedulePlanDialog
          nutrition={nutrition}
          products={products}
          onSave={(plan) => onSave(plan)}
          onClose={onClose}
        />
      )}
      {editedPhase && (
        <PhaseTextDialog
          title={editedPhase.title}
          text={nutrition[editedPhase.field]}
          onSave={(text) => onSave({ [editedPhase.field]: text })}
          onClose={onClose}
        />
      )}
    </>
  );
}

export function Nutrition({
  race,
  course,
  estimate,
  data,
  request,
}: Pick<PluginPageProps, 'data' | 'request'> & Pick<RaceAnalysis, 'race' | 'course' | 'estimate'>) {
  const action = useAction();
  const [editing, setEditing] = useState<Editing | null>(null);
  const racePlan = data.racePlans.find((candidate) => candidate.eventId === race.id);
  const courseId = course?.id ?? null;
  const nutrition = racePlan?.nutrition ?? emptyRaceNutrition;
  const { products = [], usualPerHour: usual, goalPerHour: goal } = data.profile?.nutrition ?? {};
  const intake = hourlyIntake(nutrition.schedule, products);
  const saveNutrition = (changes: Partial<RaceNutrition>) =>
    mutate(request, [
      raceDayCommand({ nutrition: { ...nutrition, ...changes } }, racePlan, race.id, courseId),
    ]);
  return (
    <div className="race-analysis race-nutrition" aria-busy={action.busy}>
      <PageHeader
        eyebrow="Race / Nutrition"
        title={race.title}
        description={dateLabel(race.date, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })}
      />
      <NeedsReviewNotice racePlan={racePlan} courseId={courseId} request={request}>
        The course or your target changed after this plan was written. Check that the nutrition plan
        still holds.
      </NeedsReviewNotice>
      <ErrorMessage error={action.error} />
      <Tabs defaultValue="race">
        <TabsList className="race-nutrition-phases" aria-label="Nutrition phase">
          <TabsTrigger value="daysBefore">Days before</TabsTrigger>
          <TabsTrigger value="breakfast">Breakfast</TabsTrigger>
          <TabsTrigger value="race">During the race</TabsTrigger>
          <TabsTrigger value="recovery">Recovery</TabsTrigger>
        </TabsList>
        {phases.map((phase) => (
          <TabsContent key={phase.field} value={phase.field}>
            <PhaseCard
              phase={phase}
              text={nutrition[phase.field]}
              busy={action.busy}
              onEdit={() => setEditing(phase.field)}
            />
          </TabsContent>
        ))}
        <TabsContent value="race">
          <div className="race-data-notice" role="note">
            <strong>Your plan, not a prescription</strong>
            <p>Targets and quantities are what you agreed and tested.</p>
          </div>
          <TargetsCard
            targets={nutrition.targets}
            usual={usual}
            goal={goal}
            planned={nutrition.schedule.length > 0 ? intake.perHour : null}
            busy={action.busy}
            onEdit={() => setEditing('targets')}
          />
          <DuringRaceCard
            nutrition={nutrition}
            products={products}
            intake={intake}
            estimate={estimate}
            busy={action.busy}
            onEdit={() => setEditing('plan')}
          />
          <RehearsalsCard race={race} data={data} request={request} />
        </TabsContent>
      </Tabs>
      <NutritionPreferences preferences={data.profile?.nutrition?.preferences ?? ''} />
      <NutritionDialog
        editing={editing}
        nutrition={nutrition}
        products={products}
        usual={usual}
        goal={goal}
        onSave={saveNutrition}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}
