'use client';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import {
  yearBeforeInclusive,
  type AgentRole,
  type GrantSummary,
  type RolePreview,
  type RoleReviewInput,
  type LibraryFile,
  type ActivityComparisonGrant,
  MAX_RACES_PER_CONNECTION,
  RACE_MATCH_BATCH_SIZE,
  pairingRoleSchema,
  describeAgentAccess,
} from '@athlete-panel/contracts';
import {
  Button,
  Checkbox,
  Input,
  ErrorMessage,
  Field,
  NativeSelect,
  localDate,
  useWorkspace,
} from '@athlete-panel/ui';
import { AccessExpiry, AccessSummary, RoleNotice } from './access-summary';
import { useWorkoutDateDraft, WorkoutDateFields } from './workout-coverage';
import { RecordingSelection } from './activity-access';
import { FileAccess } from './workout-files';
import { eventTitlesById, upcomingRaces } from './connection-periods';

const durations = { 1: '1 hour', 4: '4 hours', 24: '24 hours', 168: '1 week', 720: '30 days' };
function RolePicker({ role, choose }: { role: AgentRole; choose: (role: AgentRole) => void }) {
  const { publicDemo, envelope } = useWorkspace();
  const activities = envelope.plugins.some((p) => p.id === 'activity-records' && p.enabled);
  const roles: Record<AgentRole, string> = {
    'Full coaching': publicDemo
      ? 'Review shared history, log workouts and propose training changes.'
      : activities
        ? 'Read private notes, heart rate readings, exact GPS and files. Propose training changes and log workouts.'
        : 'Read private notes and files. Propose training changes and log workouts.',
    Analyse: 'Read only. No proposals. Ask questions about your training history.',
    Plan: 'Review history and propose workouts, programs and goals. No logging.',
  };
  return (
    <fieldset className="access-profiles">
      <legend>What would you like your assistant to do?</legend>
      {(Object.keys(roles) as AgentRole[]).map((name) => (
        <label key={name}>
          <input
            type="radio"
            name="role"
            value={name}
            checked={role === name}
            onChange={() => choose(name)}
          />
          <span>
            <strong>{name}</strong>
            <small>{roles[name]}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function useRolePreview(choice: RoleReviewInput | null) {
  const { request } = useWorkspace();
  const key = JSON.stringify(choice);
  const [state, setState] = useState<{ key: string; preview?: RolePreview; error?: string }>();
  useEffect(() => {
    if (key === 'null') return;
    let active = true;
    const id = setTimeout(() => {
      request('agent-bridge', 'preview-role', JSON.parse(key))
        .then((preview) => {
          if (active) setState({ key, preview });
        })
        .catch((e: Error) => {
          if (active) setState({ key, error: e.message });
        });
    }, 100);
    return () => {
      active = false;
      clearTimeout(id);
    };
  }, [key, request]);
  return state?.key === key ? state : { preview: undefined, error: undefined };
}

function Preview({ result, previous }: { result: RolePreview; previous?: GrantSummary }) {
  const { data, publicDemo } = useWorkspace();
  const timeZone = data.profile?.timezone ?? 'UTC',
    today = localDate(new Date(), timeZone);
  const titles = eventTitlesById(data.events);
  const current = previous ? describeAgentAccess(previous, titles, today) : [];
  const next = describeAgentAccess(result.access, titles, today);
  return (
    <>
      <strong>{result.role}</strong>
      <AccessSummary
        grant={result.access}
        today={today}
        publicDemo={publicDemo}
        expiry={<AccessExpiry value={result.expiresAt} timeZone={timeZone} />}
      />
      {!publicDemo && <RoleNotice />}
      {result.role !== 'Analyse' && <p>You approve changes before they take effect.</p>}
      {previous ? (
        <>
          <h4>Access added or changed</h4>
          {next
            .filter((x) => !current.includes(x))
            .map((x) => (
              <p key={x}>{x}</p>
            ))}
          <h4>Access removed or replaced</h4>
          {current
            .filter((x) => !next.includes(x))
            .map((x) => (
              <p key={x}>{x}</p>
            ))}
        </>
      ) : (
        <details>
          <summary>All access details</summary>
          {next.map((x) => (
            <p key={x}>{x}</p>
          ))}
        </details>
      )}
    </>
  );
}

export function RoleSwitch({
  grant,
  renewal,
  busy,
  submit,
}: {
  grant: GrantSummary;
  renewal: string;
  busy: boolean;
  submit: (value: { choice: Extract<RoleReviewInput, { kind: 'switch' }>; review: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<AgentRole>('Full coaching');
  const { data } = useWorkspace();
  const choice = { kind: 'switch', role, id: grant.id, terms: 1, renewal } as const;
  const { preview, error } = useRolePreview(open ? choice : null);
  if (!open)
    return (
      <Button variant="outline" disabled={busy} onClick={() => setOpen(true)}>
        Switch role and renew
      </Button>
    );
  return (
    <section className="approval-options">
      <h3>Current legacy access</h3>
      {describeAgentAccess(
        grant,
        eventTitlesById(data.events),
        localDate(new Date(), data.profile?.timezone ?? 'UTC'),
      ).map((line) => (
        <p key={line}>{line}</p>
      ))}
      <RolePicker role={role} choose={setRole} />
      <h3>Proposed access</h3>
      {preview ? (
        <Preview result={preview} previous={grant} />
      ) : error ? (
        <ErrorMessage error={error} />
      ) : (
        <p role="status">Checking access…</p>
      )}
      <Button disabled={busy} variant="outline" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      <Button
        disabled={busy || !preview}
        onClick={() => preview && submit({ choice, review: preview.review })}
      >
        Confirm switch and renewal
      </Button>
    </section>
  );
}

export function ConnectionAccess({
  id,
  label,
  reviewedAt,
  today,
  footer,
  children,
}: {
  id: string;
  label: string;
  reviewedAt: string;
  today: string;
  footer: ReactNode;
  children: (ready: boolean) => ReactNode;
}) {
  const { data, publicDemo, weekStartsOn, envelope } = useWorkspace();
  const enabled = (plugin: string) => envelope.plugins.some((p) => p.id === plugin && p.enabled);
  const races = upcomingRaces(data.events, today);
  const [role, choose] = useState<AgentRole>('Full coaching');
  const [duration, setDuration] = useState(publicDemo ? 1 : 720);
  const [files, setFiles] = useState<LibraryFile[]>();
  const [recordings, setRecordings] = useState<ActivityComparisonGrant['recordings']>('all');
  const [ids, setIds] = useState(() => races.slice(0, MAX_RACES_PER_CONNECTION).map((r) => r.id));
  const [past, setPast] = useState({ from: today.slice(0, 4) + '-01-01', to: today });
  const [pastIds, setPastIds] = useState<string[] | 'all'>('all');
  const pastOptions = data.events.filter(
    (r) => r.kind === 'race' && r.date >= past.from && r.date <= past.to,
  );
  const [injuries, setInjuries] = useState({ from: yearBeforeInclusive(today), to: today });
  const draft = useWorkoutDateDraft(today);
  const full = role === 'Full coaching' && !publicDemo;
  const summary = useRef<HTMLElement>(null);
  const choice = pairingRoleSchema.safeParse({
    kind: 'pair',
    id,
    label,
    role,
    reviewedAt,
    terms: 1,
    weekStartsOn,
    expiresInHours: duration,
    ...(full && {
      workoutDates: draft.dates,
      injuries,
      files: files?.map(({ id, revision }) => ({ id, revision })) ?? 'all',
      recordings,
      ...(enabled('race-analysis') && { pastRaces: { ...past, raceIds: pastIds } }),
      ...(enabled('race-analysis') &&
        ids.length > 0 && { races: races.filter((r) => ids.includes(r.id)).map((r) => r.id) }),
    }),
  });
  const valid = choice.success && !(full && draft.invalidRange);
  const { preview, error } = useRolePreview(valid ? choice.data : null);
  return (
    <div className="connection-access">
      <div className="approval-options">
        <RolePicker role={role} choose={choose} />
        {!publicDemo && (
          <Field label="Access duration">
            <NativeSelect
              name="expiresInHours"
              value={duration}
              onChange={(event) => setDuration(Number(event.target.value))}
            >
              {Object.entries(durations).map(([v, name]) => (
                <option key={v} value={v}>
                  {name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        {full && (
          <details className="connection-scope">
            <summary>Access boundaries</summary>
            <WorkoutDateFields draft={draft} />
            <h3>Injury changes</h3>
            <div className="form-grid">
              {(['from', 'to'] as const).map((field) => (
                <Field key={field} label={'Injury changes ' + field}>
                  <Input
                    type="date"
                    value={injuries[field]}
                    max={today}
                    onChange={(event) => setInjuries({ ...injuries, [field]: event.target.value })}
                  />
                </Field>
              ))}
            </div>
            {enabled('activity-records') && (
              <>
                <h3>Recordings</h3>
                <RecordingSelection
                  single
                  value={recordings}
                  onChange={setRecordings}
                  sensors={['heartRate', 'cadence', 'power']}
                  from={null}
                  to={today}
                />
              </>
            )}
            <h3>Workout files</h3>
            <FileAccess files={files} onChange={setFiles} />
            {enabled('race-analysis') && races.length > 0 && (
              <fieldset>
                <legend>Races to prepare · choose up to {MAX_RACES_PER_CONNECTION}</legend>
                {races.map((r) => (
                  <label key={r.id} className="checkbox-row">
                    <Checkbox
                      checked={ids.includes(r.id)}
                      disabled={!ids.includes(r.id) && ids.length >= MAX_RACES_PER_CONNECTION}
                      onCheckedChange={(v) =>
                        setIds(v === true ? [...ids, r.id] : ids.filter((id) => id !== r.id))
                      }
                    />
                    {r.title} · {r.date}
                  </label>
                ))}
              </fieldset>
            )}
            {enabled('race-analysis') && (
              <fieldset>
                <legend>Race history</legend>
                <p>
                  Share all races in the date range or select up to {RACE_MATCH_BATCH_SIZE} for
                  history and matching.
                </p>
                <div className="form-grid">
                  {(['from', 'to'] as const).map((field) => (
                    <Field
                      key={field}
                      label={field === 'from' ? 'First race date' : 'Last race date'}
                    >
                      <Input
                        type="date"
                        max={today}
                        value={past[field]}
                        onChange={(event) => {
                          const range = { ...past, [field]: event.target.value };
                          setPast(range);
                          if (pastIds !== 'all')
                            setPastIds(
                              pastIds.filter((id) =>
                                pastOptions.some(
                                  (r) => r.id === id && r.date >= range.from && r.date <= range.to,
                                ),
                              ),
                            );
                        }}
                      />
                    </Field>
                  ))}
                </div>
                <label className="checkbox-row">
                  <Checkbox
                    checked={pastIds === 'all'}
                    onCheckedChange={(v) => setPastIds(v === true ? 'all' : [])}
                  />
                  All races in these dates
                </label>
                {pastIds === 'all' ? (
                  <p>
                    Race history and new past races use these dates. Matching covers all past races
                    in shared activity history.
                  </p>
                ) : (
                  pastOptions.map((r) => (
                    <label key={r.id} className="checkbox-row">
                      <Checkbox
                        checked={pastIds.includes(r.id)}
                        disabled={
                          pastIds.length >= RACE_MATCH_BATCH_SIZE && !pastIds.includes(r.id)
                        }
                        onCheckedChange={(v) =>
                          setPastIds(
                            v === true ? [...pastIds, r.id] : pastIds.filter((id) => id !== r.id),
                          )
                        }
                      />
                      {r.title} · {r.date}
                    </label>
                  ))
                )}
              </fieldset>
            )}
          </details>
        )}
      </div>
      <aside className="approval-decision">
        <section
          ref={summary}
          tabIndex={-1}
          className="connection-receipt"
          aria-label="Access summary"
          aria-live="polite"
        >
          <h2>Access summary</h2>
          {!valid ? (
            <p>Check the agent name, dates and selected files, races or recordings.</p>
          ) : preview ? (
            <>
              <input name="choice" type="hidden" value={JSON.stringify(choice.data)} />
              <input name="review" type="hidden" value={preview.review} />
              <Preview result={preview} />
            </>
          ) : error ? (
            <ErrorMessage error={error} />
          ) : (
            <p role="status">Checking access…</p>
          )}
        </section>
        <p className="form-footnote">
          Your external agent may send shared data to its model provider. Secrets and raw provider
          payloads stay private.
        </p>
        {footer}
        <div className="dialog-actions approval-actions">
          <button
            type="button"
            className="review-access"
            onClick={() => {
              summary.current?.focus({ preventScroll: true });
              summary.current?.scrollIntoView({ block: 'start' });
            }}
          >
            <strong>
              {role} · {durations[duration as keyof typeof durations]}
            </strong>
            <span>Review access</span>
          </button>
          {children(!!preview && valid)}
        </div>
      </aside>
    </div>
  );
}
