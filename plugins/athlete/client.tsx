'use client';
import { CoachingHistory } from './coaching-history';
import { CoachingSettings } from './coaching-settings';
import { InjuryTimeline } from './injury-progress';

import {
  heartRateZoneBoundsSchema,
  thresholdSourceLabels,
  thresholdSourceText,
  powerZoneBoundsSchema,
  type CommandInput,
  type EntityChange,
  type Profile,
  type ThresholdSource,
} from '@athlete-panel/contracts';
import {
  AddButton,
  Alert,
  Button,
  dateLabel,
  EmptyState,
  ErrorMessage,
  Field,
  Input,
  MarkdownContent,
  NativeSelect,
  BackToSettings,
  OperationalStatus,
  orderedWeekdays,
  PageHeader,
  resolveWeekStartsOn,
  SubmitButton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  useAction,
  useConfirm,
  useDraftNavigation,
  useTabInAddress,
  useWorkspace,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { Check, Edit3, Flag, HeartPulse, NotebookPen, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent, type RefObject } from 'react';
import { eventDeleteQuestion, mutate } from '../training/public/client';
import { effectiveDate, defaultPowerZones, powerBounds } from '../training/public/shared';
import { OnboardingDialog } from './onboarding-client';
import { PreferenceFields, suggestedPreferences } from './preferences';
import { NutritionSettings } from './nutrition-settings';
import { ActivitySourceOptions } from './activity-sources-client';
import { SettingsDirectory, useSettingsFocus } from './settings-directory';
import { SignOutOtherDevices } from './sign-out-other-devices';
export const contributions = { welcome: OnboardingDialog };

import { ContextEditor, type ContextKind } from './context-editor';
type ThresholdName = keyof NonNullable<Profile['thresholdSources']>;
const thresholdNames: ThresholdName[] = ['maxHeartRate', 'restingHeartRate', 'heartRateZones'];
function ThresholdSourceFields({
  name,
  label,
  saved,
  value,
}: {
  name: ThresholdName;
  label: string;
  saved: ThresholdSource | undefined;
  value?: string;
}) {
  const [source, setSource] = useState(saved?.source ?? '');
  const summary = [value, saved && thresholdSourceText(saved, new Date().getFullYear())]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="form-grid">
      <Field label={`Source of ${label}`} hint={summary || undefined}>
        <NativeSelect
          name={`${name}Source`}
          value={source}
          onChange={(event) => setSource(event.target.value)}
        >
          <option value="">Not recorded</option>
          {Object.entries(thresholdSourceLabels).map(([source, text]) => (
            <option key={source} value={source}>
              {text}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label={`Date of ${label}`}>
        <Input
          type="date"
          name={`${name}Date`}
          defaultValue={saved?.date ?? ''}
          disabled={!source}
        />
      </Field>
    </div>
  );
}
function ProfileForm({
  data,
  request,
  onDirty,
}: PluginPageProps & { onDirty: (dirty: boolean) => void }) {
  // A refresh must never advance the revision attached to an unsaved draft.
  const [profile, setProfile] = useState(data.profile);
  const [ftp, setFtp] = useState(profile?.ftpWatts ?? null);
  const [limits, setLimits] = useState(
    (profile?.powerZonePercentFtp ?? defaultPowerZones).join(', '),
  );
  const parsedLimits = powerZoneBoundsSchema.safeParse(limits.split(',').map(Number));
  const stale = (data.profile?.revision ?? 0) > (profile?.revision ?? 0);
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [preferences, setPreferences] = useState(() => suggestedPreferences(profile, detected));
  const weekPreference = preferences.weekStartsOnPreference;
  const days = orderedWeekdays(resolveWeekStartsOn(weekPreference, navigator.language));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const form = new FormData(event.currentTarget);
    const zones = (name: string) =>
      String(form.get(name) ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
        .map(Number);
    for (const name of ['cyclingZones', 'runningZones']) {
      if (!heartRateZoneBoundsSchema.safeParse(zones(name)).success) {
        const input = event.currentTarget.elements.namedItem(name);
        if (input instanceof HTMLInputElement) {
          input.setCustomValidity(
            'Enter up to six whole numbers from 1 to 300 in increasing order, separated by commas.',
          );
          input.reportValidity();
        }
        return;
      }
    }
    if (!parsedLimits.success) {
      action.setError(
        'Enter six increasing whole percentages from 1 to 500 for the cycling power zones.',
      );
      return;
    }
    const heartRate = (name: string) => (form.get(name) ? Number(form.get(name)) : null);
    const changedThresholds: Record<ThresholdName, boolean> = {
      maxHeartRate: heartRate('maxHeartRateBpm') !== (profile?.maxHeartRateBpm ?? null),
      restingHeartRate: heartRate('restingHeartRateBpm') !== (profile?.restingHeartRateBpm ?? null),
      heartRateZones:
        zones('cyclingZones').join() !== (profile?.heartRateZones.cycling ?? []).join() ||
        zones('runningZones').join() !== (profile?.heartRateZones.running ?? []).join(),
    };
    const values = {
      ...(profile?.powerZonePercentFtp ||
      parsedLimits.data.some((value, i) => value !== defaultPowerZones[i])
        ? { powerZonePercentFtp: parsedLimits.data }
        : {}),
      displayName: String(form.get('displayName')),
      timezone: String(form.get('timezone')),
      units: String(form.get('units')) as 'metric' | 'imperial',
      language: 'en' as const,
      weekStartsOnPreference: weekPreference,
      goals: String(form.get('goals')),
      ftpWatts: form.get('ftpWatts') ? Number(form.get('ftpWatts')) : null,
      restingHeartRateBpm: heartRate('restingHeartRateBpm'),
      maxHeartRateBpm: heartRate('maxHeartRateBpm'),
      heartRateZones: { cycling: zones('cyclingZones'), running: zones('runningZones') },
      thresholdSources: Object.fromEntries(
        thresholdNames.flatMap((name) => {
          const source = String(form.get(`${name}Source`));
          const date = String(form.get(`${name}Date`) ?? '') || null;
          const previous = profile?.thresholdSources?.[name];
          const sourceEdited =
            source !== (previous?.source ?? '') || date !== (previous?.date ?? null);
          return source && (sourceEdited || !changedThresholds[name])
            ? [[name, { source, date }]]
            : [];
        }),
      ),
      weeklyAvailability: Object.fromEntries(
        days.map((day) => [day, Math.round(Number(form.get(day) ?? 0) * 3600)]),
      ) as any,
    };
    await action.run(async () => {
      const result = await mutate(request, [
        { action: 'profile.set', expectedRevision: profile?.revision ?? null, values },
      ]);
      const next = (result.changes as EntityChange[]).find(
        (change) => change.entity === 'profile',
      )?.after;
      if (next && 'displayName' in next) setProfile(next);
      onDirty(false);
      setSaved(true);
    });
  }
  return (
    <div className="profile-layout">
      <form
        key={profile?.revision ?? 'new'}
        onSubmit={submit}
        onChange={() => {
          onDirty(true);
          setSaved(false);
        }}
      >
        <section className="profile-form-section">
          <h2>Athlete profile</h2>
          {stale && (
            <Alert className="callout" role="status">
              <p>
                This profile changed elsewhere. Your draft is preserved. Copy anything you want to
                keep before loading the saved version.
              </p>
              <Button
                variant="outline"
                type="button"
                className="button"
                disabled={action.busy}
                onClick={() => {
                  onDirty(false);
                  setProfile(data.profile);
                  setPreferences(suggestedPreferences(data.profile, detected));
                  setFtp(data.profile?.ftpWatts ?? null);
                  setLimits((data.profile?.powerZonePercentFtp ?? defaultPowerZones).join(', '));
                  setSaved(false);
                  action.setError(null);
                }}
              >
                Load saved profile
              </Button>
            </Alert>
          )}
          <div className="form-grid">
            <Field label="Display name">
              <Input
                required
                name="displayName"
                defaultValue={profile?.displayName ?? ''}
                placeholder="Your name"
                maxLength={255}
              />
            </Field>
          </div>
          <PreferenceFields
            value={preferences}
            onChange={(next) => {
              onDirty(true);
              setSaved(false);
              setPreferences(next);
            }}
            detected={detected}
          />
          <Field label="Training goals">
            <Textarea
              name="goals"
              rows={3}
              maxLength={4000}
              defaultValue={profile?.goals ?? ''}
              placeholder="What are you working toward?"
            />
          </Field>
        </section>
        <section className="profile-form-section">
          <h2>Weekly availability</h2>
          <div className="availability-grid">
            {days.map((day) => (
              <Field label={day.slice(0, 3).replace(/^./, (s) => s.toUpperCase())} key={day}>
                <Input
                  type="number"
                  step="0.25"
                  min="0"
                  max="24"
                  name={day}
                  aria-label={`${day} available hours`}
                  defaultValue={(profile?.weeklyAvailability[day] ?? 0) / 3600}
                />
              </Field>
            ))}
          </div>
        </section>
        <section className="profile-form-section">
          <h2>Training zones</h2>
          <p>
            Use your own measured zones, as ascending upper bounds in bpm separated by commas. Leave
            unknown values blank.
          </p>
          <div className="form-grid">
            <Field label="Cycling heart-rate zones">
              <Input
                name="cyclingZones"
                onInput={(e) => e.currentTarget.setCustomValidity('')}
                placeholder="e.g. 120, 140, 155, 170, 185"
                defaultValue={profile?.heartRateZones.cycling.join(', ') ?? ''}
              />
            </Field>
            <Field label="Running heart-rate zones">
              <Input
                name="runningZones"
                onInput={(e) => e.currentTarget.setCustomValidity('')}
                placeholder="e.g. 125, 145, 160, 175, 190"
                defaultValue={profile?.heartRateZones.running.join(', ') ?? ''}
              />
            </Field>
          </div>
          <ThresholdSourceFields
            name="heartRateZones"
            label="heart-rate zones"
            saved={profile?.thresholdSources?.heartRateZones}
          />
          <div className="form-grid">
            <Field label="Resting heart rate · bpm">
              <Input
                type="number"
                min="25"
                max="120"
                step="1"
                name="restingHeartRateBpm"
                placeholder="Unknown"
                defaultValue={profile?.restingHeartRateBpm ?? ''}
              />
            </Field>
            <Field label="Maximum heart rate · bpm">
              <Input
                type="number"
                min="100"
                max="240"
                step="1"
                name="maxHeartRateBpm"
                placeholder="Unknown"
                defaultValue={profile?.maxHeartRateBpm ?? ''}
              />
            </Field>
          </div>
          <ThresholdSourceFields
            name="restingHeartRate"
            label="resting heart rate"
            saved={profile?.thresholdSources?.restingHeartRate}
            value={profile?.restingHeartRateBpm ? `${profile.restingHeartRateBpm} bpm` : undefined}
          />
          <ThresholdSourceFields
            name="maxHeartRate"
            label="maximum heart rate"
            saved={profile?.thresholdSources?.maxHeartRate}
            value={profile?.maxHeartRateBpm ? `${profile.maxHeartRateBpm} bpm` : undefined}
          />
          <Field label="Cycling FTP · watts">
            <Input
              type="number"
              min="1"
              max="3000"
              step="1"
              name="ftpWatts"
              onChange={(event) => setFtp(Number(event.currentTarget.value) || null)}
              placeholder="Unknown"
              defaultValue={profile?.ftpWatts ?? ''}
            />
          </Field>
          <Field label="Cycling power zones · % FTP">
            <Input
              value={limits}
              onChange={(event) => setLimits(event.currentTarget.value)}
              aria-describedby="power-zone-help"
            />
          </Field>
          <p id="power-zone-help">
            Upper limits for Z1–Z6, separated by commas. Z7 starts above the last limit.
          </p>
          {ftp && parsedLimits.success ? (
            <p>
              {powerBounds(ftp, parsedLimits.data)
                .map((w, i) => 'Z' + (i + 1) + ' ≤ ' + w + ' W')
                .join(' · ')}{' '}
              · Z7 &gt; {powerBounds(ftp, parsedLimits.data).at(-1)} W
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setLimits(defaultPowerZones.join(', '));
              onDirty(true);
              setSaved(false);
            }}
          >
            Reset power zones
          </Button>
        </section>
        <ErrorMessage error={action.error} />
        {saved && (
          <div className="success-message" role="status">
            <Check size={15} />
            Profile saved.
          </div>
        )}
        <SubmitButton busy={action.busy}>Save profile</SubmitButton>
      </form>
    </div>
  );
}

const settingsTabs = {
  profile: 'Profile & zones',
  'activity-sources': 'Activity sources',
  coaching: 'Coaching',
  nutrition: 'Nutrition',
  notes: 'Notes',
  events: 'Events',
  injuries: 'Injury constraints',
} as const;

const settingsTabIds = [
  'directory',
  'app-status',
  ...(Object.keys(settingsTabs) as (keyof typeof settingsTabs)[]),
] as const;

export default function AthletePage(props: PluginPageProps) {
  const [tab, setTab] = useTabInAddress(settingsTabIds);
  const { directory, heading } = useSettingsFocus(tab);
  if (tab === 'directory') return <SettingsDirectory listRef={directory} />;
  if (tab === 'app-status')
    return (
      <>
        <BackToSettings />
        <OperationalStatus fullPage headingRef={heading} />
      </>
    );
  return <AthleteSettings page={props} tab={tab} setTab={setTab} heading={heading} />;
}

function AthleteSettings({
  page,
  tab,
  setTab,
  heading,
}: {
  page: PluginPageProps;
  tab: keyof typeof settingsTabs;
  setTab: (tab: keyof typeof settingsTabs) => void;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const confirm = useConfirm();
  const { envelope, publicDemo, isMobile } = useWorkspace();
  const compactSources = tab === 'activity-sources' && isMobile;
  const { data, request } = page;
  const [profileDirty, setProfileDirty] = useState(false);
  const [nutritionDirty, setNutritionDirty] = useState(false);
  const [coachingDirty, setCoachingDirty] = useState(false);
  useDraftNavigation(() => profileDirty || nutritionDirty);
  const [editing, setEditing] = useState<{ kind: ContextKind; record?: any } | null>(null);
  const action = useAction();
  const kind: ContextKind = tab === 'notes' ? 'note' : tab === 'events' ? 'event' : 'injury';
  const records = tab === 'notes' ? data.notes : tab === 'events' ? data.events : data.injuries;
  return (
    <>
      <BackToSettings />
      <PageHeader
        title={compactSources ? 'Activity sources' : 'Settings'}
        headingRef={heading}
        actions={
          tab !== 'profile' &&
          tab !== 'activity-sources' &&
          tab !== 'coaching' &&
          tab !== 'nutrition' && (
            <AddButton onClick={() => setEditing({ kind })}>Add {kind}</AddButton>
          )
        }
      />
      <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)}>
        <TabsList
          className={compactSources ? 'workspace-tabs source-mobile-tabs' : 'workspace-tabs'}
          aria-label="Athlete settings"
        >
          {Object.entries(settingsTabs).map(([value, label]) => (
            <TabsTrigger key={value} value={value}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab}>
          <div hidden={tab !== 'profile'}>
            {(tab === 'profile' || profileDirty) && (
              <ProfileForm
                key={`setup-${envelope.onboarding?.revision ?? 0}`}
                {...page}
                onDirty={setProfileDirty}
              />
            )}
            {tab === 'profile' && !publicDemo && <SignOutOtherDevices />}
          </div>
          <div hidden={tab !== 'nutrition'}>
            {(tab === 'nutrition' || nutritionDirty) && (
              <NutritionSettings
                {...page}
                onDirty={setNutritionDirty}
                onOpenProfile={() => setTab('profile')}
              />
            )}
          </div>
          <div hidden={tab !== 'coaching'}>
            {(tab === 'coaching' || coachingDirty) && (
              <CoachingSettings onDirty={setCoachingDirty} />
            )}
            {tab === 'coaching' && <CoachingHistory />}
          </div>
          {tab === 'activity-sources' && <ActivitySourceOptions />}
          {(tab === 'notes' || tab === 'events' || tab === 'injuries') && (
            <>
              <ErrorMessage error={action.error} />
              {!records.length ? (
                <EmptyState
                  icon={
                    kind === 'note' ? (
                      <NotebookPen size={25} />
                    ) : kind === 'event' ? (
                      <Flag size={25} />
                    ) : (
                      <HeartPulse size={25} />
                    )
                  }
                  title={
                    kind === 'note'
                      ? 'A place for the little details'
                      : kind === 'event'
                        ? 'Give yourself a date to aim for'
                        : 'No injury constraints recorded'
                  }
                  action={
                    <Button
                      variant="outline"
                      className="button"
                      onClick={() => setEditing({ kind })}
                    >
                      <Plus size={15} />
                      Add {kind}
                    </Button>
                  }
                >
                  {kind === 'note'
                    ? 'Travel, fatigue, or a good day. Keep useful context alongside your training.'
                    : kind === 'event'
                      ? 'Add a race, a goal, or another date that matters.'
                      : 'Record a constraint when it needs to inform your training.'}
                </EmptyState>
              ) : (
                records.map((record: any) => {
                  const date =
                    kind === 'note'
                      ? effectiveDate(record, data.plans)
                      : kind === 'event'
                        ? record.date
                        : record.startDate;
                  return (
                    <div className="context-record" key={record.id}>
                      <div className="context-record-icon">
                        {kind === 'note' ? (
                          <NotebookPen size={18} />
                        ) : kind === 'event' ? (
                          <Flag size={18} />
                        ) : (
                          <HeartPulse size={18} />
                        )}
                      </div>
                      <div className="context-record-copy">
                        <strong>{record.title ?? record.bodyPart}</strong>
                        <small>
                          {date
                            ? dateLabel(date, { day: 'numeric', month: 'long', year: 'numeric' })
                            : 'Undated plan'}
                          {kind === 'injury' &&
                            ` · ${record.endDate ? `until ${dateLabel(record.endDate)}` : 'ongoing'} · ${record.severity}`}
                          {kind === 'event' && ` · ${record.kind}`}
                        </small>
                        <MarkdownContent
                          source={record.body ?? record.description ?? record.notes}
                        />
                        {kind === 'injury' && <InjuryTimeline editable injury={record} />}
                        {kind === 'injury' && record.notes && (
                          <section className="context-record-notes" aria-label="Additional notes">
                            <h3>Additional notes</h3>
                            <MarkdownContent source={record.notes} />
                          </section>
                        )}
                      </div>
                      <div className="row-action-group">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="icon-button"
                          aria-label={`Edit ${kind}`}
                          onClick={() => setEditing({ kind, record })}
                        >
                          <Edit3 size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="icon-button"
                          aria-label={`Delete ${kind}`}
                          disabled={action.busy}
                          onClick={async () => {
                            if (
                              await confirm(
                                eventDeleteQuestion(data, record.id) ?? `Delete this ${kind}?`,
                              )
                            )
                              void action.run(() =>
                                mutate(request, [
                                  {
                                    action: `${kind}.delete`,
                                    id: record.id,
                                    expectedRevision: record.revision,
                                  } as CommandInput,
                                ]),
                              );
                          }}
                        >
                          <Trash2 size={15} />
                        </Button>
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
      {editing && <ContextEditor {...editing} onClose={() => setEditing(null)} />}
    </>
  );
}
