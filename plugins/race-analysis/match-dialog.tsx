'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  activityProviderLabel,
  matchesSavedSchema,
  downloadSummary,
  garminRetrieval,
  garminRetrievalLabels,
  isRouteImport,
  raceFileLimit,
  recordedRouteLabel,
  retainsAttachedFit,
  responseError,
  type MatchCandidate,
  type MatchRow,
  type OwnerMatchCommand,
  type RaceAsset,
  type RaceLink,
  type RaceRecording,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import {
  Button,
  Checkbox,
  Field,
  Input,
  Modal,
  NativeSelect,
  distance,
  duration,
  dateLabel,
  useWorkspace,
} from '@athlete-panel/ui';
import { CourseRoute } from './course-figures';
import { elevationLabel } from './presentation';

const raceDate = (date: string) =>
  dateLabel(date, { day: 'numeric', month: 'short', year: 'numeric' });
const providerName = (provider: MatchCandidate['provider']) =>
  provider === 'manual' ? 'Manual' : activityProviderLabel(provider);
const startTime = (instant: string | null, timezone?: string) =>
  instant
    ? new Date(instant).toLocaleTimeString('en-GB', {
        timeZone: timezone ?? 'UTC',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Time unknown';

type Choice = { id: string; route: OwnerMatchCommand['route'] };
const skip: Choice = { id: 'skip', route: 'none' };
function routeDecision(
  row: MatchRow,
  choice: Choice,
  selected: MatchCandidate | undefined,
  file?: File,
) {
  if (
    row.hasFitWithoutRoute &&
    retainsAttachedFit(row.activityId, selected?.id ?? null, choice.route)
  )
    return 'Keep FIT measurements without a route';
  const retrieval = garminRetrieval(choice.route, selected);
  const actions = {
    none: 'No recorded route',
    manual: file?.name ?? 'Upload recording',
    enrich: garminRetrievalLabels.enrich,
    tryGarmin: garminRetrievalLabels.attempt,
    provider: selected ? 'Import ' + providerName(selected.provider) + ' track' : 'Import track',
    keep: 'Keep route',
    course: 'Use course copy',
  };
  return (
    (retrieval ? garminRetrievalLabels[retrieval] : actions[choice.route]) +
    (row.hasFitWithoutRoute
      ? ' · Detach previous FIT measurements'
      : row.route && choice.route !== 'keep' && choice.route !== 'enrich'
        ? ' · Detach previous route'
        : '')
  );
}

function command(row: MatchRow, choice: Choice): OwnerMatchCommand {
  const selected = row.candidates.find((c) => c.id === choice.id);
  return {
    action: 'raceLink.set',
    operation: choice.id === 'unlink' ? 'unlink' : row.recording || row.route ? 'relink' : 'link',
    raceId: row.raceId,
    expectedLinkRevision: row.expectedLinkRevision,
    expectedRaceRevision: row.expectedRaceRevision,
    matchDigest: row.matchDigest,
    activityId: selected?.id ?? null,
    expectedActivityRevision: selected?.revision ?? null,
    route: choice.route,
  };
}
async function manualUpload(file: File, payload: unknown) {
  const form = new FormData();
  form.set('file', file);
  form.set('metadata', JSON.stringify(payload));
  const response = await fetch('/api/plugins/race-analysis/uploads/recording', {
    method: 'POST',
    body: form,
  });
  const body: unknown = await response.json();
  if (!response.ok) throw new Error(responseError(body, 'Unable to upload the recording.'));
  matchesSavedSchema.parse(body);
}

function initialRoute(row: MatchRow, candidate: MatchCandidate): Choice['route'] {
  if (row.activityId === candidate.id && row.route) return 'keep';
  return !row.route && !row.hasFitWithoutRoute && candidate.garminGps?.action === 'provider'
    ? 'provider'
    : 'none';
}

function CandidateList({
  row,
  choice,
  choose,
  setFile,
  allowUpload,
}: {
  row: MatchRow;
  choice: Choice;
  choose: (choice: Choice) => void;
  setFile: (file?: File) => void;
  allowUpload: boolean;
}) {
  const { data } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const selected = row.candidates.find((c) => c.id === choice.id);
  const gps = selected?.garminGps;
  const keep = row.activityId === choice.id && row.route;
  const options = [
    { id: 'skip', label: 'Skip this race' },
    ...(row.recording || row.route
      ? [{ id: 'unlink', label: 'Unlink recording and detach its route' }]
      : []),
    ...(allowUpload ? [{ id: 'manual', label: 'GPX or FIT without a watch activity' }] : []),
    ...(row.hasCourse ? [{ id: 'course', label: 'Use a recorded copy of the saved course' }] : []),
  ];
  return (
    <fieldset className="match-row">
      <legend>
        {row.title} · {raceDate(row.date)}
      </legend>
      <p>
        Current · {row.recording ?? 'No activity'} ·{' '}
        {recordedRouteLabel(row.route, row.hasFitWithoutRoute)}
      </p>
      {row.hasReview && <p>The saved review keeps its own watch snapshot.</p>}
      {row.candidates.length === 0 ? (
        <p>No compatible recording found. Check the activity import or add a GPX or FIT.</p>
      ) : (
        row.ambiguous &&
        row.activityId !== selected?.id && (
          <p>Check the time and distance. There is no clear match.</p>
        )
      )}
      {row.candidates.map((c) => (
        <label key={c.id} className="match-candidate">
          <input
            type="radio"
            name={row.raceId}
            disabled={c.conflict}
            checked={choice.id === c.id}
            onChange={() => choose({ id: c.id, route: initialRoute(row, c) })}
          />
          <span>
            <strong>
              {providerName(c.provider)} · {startTime(c.startedAt, data.profile?.timezone)}
            </strong>{' '}
            · {duration(c.durationSeconds)} · {distance(c.distanceMeters, units)} ·{' '}
            {c.elevationMeters === null
              ? 'Ascent unknown'
              : elevationLabel(c.elevationMeters, units) + ' ascent'}{' '}
            {c.garminGps ? (
              <small>
                {c.garminGps.reason}
                {c.garminGps.retryAt &&
                  ' Retry after ' +
                    new Date(c.garminGps.retryAt).toLocaleTimeString('en-GB', {
                      timeZone: data.profile?.timezone,
                    }) +
                    '.'}
              </small>
            ) : c.routeAvailable ? (
              ' · Route available'
            ) : (
              ' · No provider route'
            )}
            <small>
              {row.activityId === c.id && 'Current recording · '}
              {c.reasons.join(' · ')}
            </small>
          </span>
        </label>
      ))}
      {gps?.action && !(keep && row.route === 'garmin') && (
        <div className="match-gps">
          <label className="checkbox-row">
            <Checkbox
              checked={isRouteImport(choice.route)}
              onCheckedChange={(checked) =>
                choose({
                  ...choice,
                  route: checked === true && gps.action ? gps.action : keep ? 'keep' : 'none',
                })
              }
            />
            {gps.action === 'tryGarmin'
              ? 'Try Garmin for this recording'
              : 'Save GPS track with this race'}
          </label>
          <small>
            {gps.action === 'tryGarmin'
              ? 'Only on confirmation, download the original to check for GPS. If it has no track, review a link-only choice.'
              : garminRetrievalLabels[gps.evidence === 'cached' ? 'cached' : 'download']}
          </small>
        </div>
      )}
      {options.map((o) => (
        <label className="checkbox-row" key={o.id}>
          <input
            type="radio"
            name={row.raceId}
            checked={choice.id === o.id}
            onChange={() =>
              choose({ id: o.id, route: o.id === 'manual' || o.id === 'course' ? o.id : 'none' })
            }
          />
          {o.label}
        </label>
      ))}
      {selected && !(gps && isRouteImport(choice.route)) && (
        <Field label="Recorded route">
          <NativeSelect
            value={choice.route}
            onChange={(event) =>
              choose({ ...choice, route: event.target.value as Choice['route'] })
            }
          >
            <option value="none">
              {row.hasFitWithoutRoute && row.activityId === selected.id
                ? 'Keep FIT measurements without a route'
                : 'Link only, no route'}
            </option>
            {row.activityId === selected.id && row.route && (
              <option value="keep">Keep saved recording route</option>
            )}
            {row.canEnrich && row.activityId === selected.id && (
              <option value="enrich">Enrich recording from Garmin</option>
            )}
            {selected.routeAvailable && !gps && (
              <option value="provider">Import from {providerName(selected.provider)}</option>
            )}
            {allowUpload && <option value="manual">Upload GPX or FIT</option>}
            {row.hasCourse && (
              <option value="course">Use a recorded copy of the saved course</option>
            )}
          </NativeSelect>
        </Field>
      )}
      {choice.route === 'enrich' && (
        <p>
          Download the original once to recover available measurements. Only an exact match to this
          track can be saved.
        </p>
      )}
      {choice.route === 'manual' && (
        <Field label="Recorded GPX or FIT file">
          <Input
            type="file"
            accept=".gpx,.fit"
            onChange={(e) => setFile(e.currentTarget.files?.[0])}
          />
        </Field>
      )}
    </fieldset>
  );
}

export function MatchDialog({
  races,
  selected,
  manageTrack = false,
  onClose,
}: {
  races: TrainingEvent[];
  selected: string;
  manageTrack?: boolean;
  onClose: () => void;
}) {
  const { request, refresh, data } = useWorkspace();
  const [ids, setIds] = useState([selected]),
    [rows, setRows] = useState<MatchRow[]>([]),
    [choices, setChoices] = useState<Record<string, Choice>>({});
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [preview, setPreview] = useState(false),
    [file, setFile] = useState<File>();
  const attempt = useRef(''),
    [saved, setSaved] = useState(false);
  const chosen = rows.filter((r) => (choices[r.raceId] ?? skip).id !== 'skip');
  const commands = chosen.map((row) => command(row, choices[row.raceId]!));
  const retrievals = chosen.map((row) => {
    const choice = choices[row.raceId]!;
    return garminRetrieval(
      choice.route,
      row.candidates.find((c) => c.id === choice.id),
    );
  });
  const manual = commands.some((c) => c.route === 'manual');
  const units = data.profile?.units ?? 'metric';
  async function run(work: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  // Track management starts from the saved association. Fetch fresh local evidence,
  // never infer the current run from the first or highest-scoring candidate.
  const opening = useRef<'idle' | 'searching' | 'complete'>('idle');
  useEffect(() => {
    if (manageTrack && opening.current === 'idle') {
      opening.current = 'searching';
      void search();
    }
  });
  async function search() {
    // A failed download can change availability and the match digest for several races.
    // Show the search state first so a failed refresh cannot leave a stale choice active.
    setPreview(false);
    setRows([]);
    setFile(undefined);
    await run(async () => {
      const found = await request('race-analysis', 'match-candidates', { raceIds: ids });
      const retained: Record<string, Choice> = {};
      for (const row of found) {
        const previous = rows.find((r) => r.raceId === row.raceId);
        const choice = choices[row.raceId];
        if (choice && previous?.matchDigest === row.matchDigest) retained[row.raceId] = choice;
      }
      // Preselect the saved run once. After a failed download only a choice
      // whose evidence still matches may survive Change selection.
      if (opening.current === 'searching' && found.length === 1) {
        const current = found[0];
        if (current?.raceId === selected) {
          const linked = current.candidates.find((c) => c.id === current.activityId && !c.conflict);
          if (linked) retained[selected] = { id: linked.id, route: initialRoute(current, linked) };
        }
      }
      opening.current = 'complete';
      setRows(found);
      setChoices(retained);
    });
  }
  async function save() {
    await run(async () => {
      if (!saved) {
        const payload = { idempotencyKey: attempt.current, commands };
        if (manual && file) await manualUpload(file, payload);
        else await request('race-analysis', 'save-matches', payload);
        setSaved(true);
      }
      await refresh();
      onClose();
    });
  }
  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title={
        preview
          ? 'Review recording changes'
          : manageTrack
            ? 'Manage GPS track'
            : 'Find matching activities'
      }
      className="race-dialog"
      blockDismiss={busy}
      description={
        preview
          ? 'Check each recording and route before saving. Skipped races stay unchanged.'
          : manageTrack
            ? 'Check the current recording and GPS options. Only confirming the preview saves changes or requests a download.'
            : 'Find runs and hikes on the race date. Select one race to upload a GPX or FIT.'
      }
    >
      <div className="dialog-body race-form">
        {chosen.some((row) =>
          row.candidates.some((c) => c.id === choices[row.raceId]?.id && c.provider === 'garmin'),
        ) && <strong role="status">{downloadSummary(retrievals)}</strong>}
        <fieldset className="match-body" disabled={busy}>
          {!rows.length ? (
            <>
              <legend>Choose up to 20 races</legend>
              {races.map((r) => (
                <label key={r.id} className="checkbox-row">
                  <Checkbox
                    checked={ids.includes(r.id)}
                    disabled={!ids.includes(r.id) && ids.length >= 20}
                    onCheckedChange={(v) =>
                      setIds((old) =>
                        v === true ? [...old, r.id] : old.filter((id) => id !== r.id),
                      )
                    }
                  />
                  {r.title} · {raceDate(r.date)}
                </label>
              ))}
            </>
          ) : preview ? (
            <>
              <legend className="sr-only">Recording decisions</legend>
              {rows.map((r) => {
                const choice = choices[r.raceId] ?? skip;
                const selected = r.candidates.find((c) => c.id === choice.id);
                return (
                  <section key={r.raceId} className="match-row">
                    <strong>
                      {r.title} · {raceDate(r.date)}
                    </strong>
                    {choice.id === 'skip' ? (
                      <p>Skipped · no change</p>
                    ) : (
                      <>
                        <p>
                          Before · {r.recording ?? 'No activity'} ·{' '}
                          {recordedRouteLabel(r.route, r.hasFitWithoutRoute)}
                        </p>
                        <p>
                          After ·{' '}
                          {selected
                            ? [
                                providerName(selected.provider),
                                startTime(selected.startedAt, data.profile?.timezone),
                                distance(selected.distanceMeters, units),
                              ].join(' · ')
                            : 'No activity'}{' '}
                          · {routeDecision(r, choice, selected, file)}
                        </p>
                      </>
                    )}
                  </section>
                );
              })}
              {commands.some(
                (c) => isRouteImport(c.route) || c.route === 'manual' || c.route === 'enrich',
              ) && (
                <p>
                  Saving a recording keeps available GPS, elevation, timing, distance, heart rate
                  and cadence data on your server.
                </p>
              )}
              <p>
                Your course, activity, plan, review and result stay unchanged. You can undo
                recording changes in History.
              </p>
            </>
          ) : (
            rows.map((row) => (
              <CandidateList
                key={row.raceId}
                row={row}
                choice={choices[row.raceId] ?? skip}
                allowUpload={rows.length === 1}
                setFile={setFile}
                choose={(choice) => {
                  setChoices({ ...choices, [row.raceId]: choice });
                  setFile(undefined);
                }}
              />
            ))
          )}
        </fieldset>
        {error && (
          <p role="alert">
            {error}{' '}
            {preview &&
              !saved &&
              retrievals.some(Boolean) &&
              'Use Change selection to refresh recordings. Select changed recordings again. You can link without a track or upload a file for one race.'}
          </p>
        )}
        <div className="dialog-actions">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {!!rows.length && !saved && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (preview && error) return search();
                setError('');
                if (preview) {
                  if (manual) setFile(undefined);
                  setPreview(false);
                } else setRows([]);
              }}
            >
              {preview ? 'Change selection' : 'Choose races'}
            </Button>
          )}
          {!rows.length ? (
            <Button disabled={busy || !ids.length} onClick={search}>
              {busy ? 'Searching…' : 'Find recordings'}
            </Button>
          ) : preview ? (
            <Button disabled={busy} onClick={save}>
              {saved
                ? 'Reload saved links'
                : busy
                  ? 'Saving…'
                  : error
                    ? 'Retry confirmation'
                    : 'Confirm changes'}
            </Button>
          ) : (
            <Button
              disabled={
                busy ||
                !chosen.length ||
                (manual && (!file || !file.size || file.size > raceFileLimit))
              }
              onClick={() => {
                attempt.current = crypto.randomUUID();
                setPreview(true);
                setError('');
              }}
            >
              Review changes ({chosen.length})
            </Button>
          )}
        </div>
        {manual && file && (!file.size || file.size > raceFileLimit) && (
          <p role="alert">Choose a non-empty GPX or FIT up to 10 MiB.</p>
        )}
      </div>
    </Modal>
  );
}

export function RecordingSummary({ raceId }: { raceId: string }) {
  const { data } = useWorkspace();
  const link = data.raceLinks.find((l) => l.eventId === raceId);
  if (!link || (!link.recording && !link.route)) return null;
  return <RecordedRoute key={link.id + '-' + link.revision} link={link} />;
}

function MeasurementSummary({ link }: { link: RaceLink }) {
  const { request } = useWorkspace();
  const [result, setResult] = useState<RaceRecording>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    void request('race-analysis', 'race-recording', { raceId: link.eventId })
      .then((value) => {
        if (current && value.recordingRevision === link.revision) setResult(value);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [request, link.eventId, link.revision, attempt]);
  if (failed)
    return (
      <p>
        Measurements unavailable.{' '}
        <Button
          variant="link"
          onClick={() => {
            setFailed(false);
            retry(attempt + 1);
          }}
        >
          Retry
        </Button>
      </p>
    );
  if (!result) return null;
  const c = result.coverage;
  if (!c?.timestampedSamples)
    return (
      <p>
        {result.status === 'route-only' ? 'Route only.' : 'Summary only.'}{' '}
        {result.source === 'garmin'
          ? 'In Find matching activities, select the current Garmin activity and choose Enrich recording if available.'
          : 'Choose a timestamped FIT or GPX in Find matching activities to add measurements.'}
      </p>
    );
  const labels = [
    c.series.position && 'GPS',
    c.series.elevation && 'elevation',
    c.series.distance && 'distance',
    c.series.heartRate && 'heart rate',
    c.series.cadence && 'cadence',
  ].filter(Boolean);
  const pauses = c.recordedPauses;
  return (
    <div>
      <p>
        {(!link.sampleId || link.activityId) && c.format.toUpperCase() + ' · '}
        {c.timestampedSamples.toLocaleString('en')} timestamped samples
        {labels.length > 0 && ' · ' + labels.join(', ')}
        {c.gaps > 0 && ' · ' + c.gaps + (c.gaps === 1 ? ' gap' : ' gaps')}
        {pauses && pauses.count > 0 && (
          <>
            {' '}
            · Recorded pauses {pauses.seconds < 1 ? '<1' : Math.round(pauses.seconds)} s (
            {pauses.count} {pauses.count === 1 ? 'stop' : 'stops'})
          </>
        )}
      </p>
      {result.source === 'garmin' &&
        result.provenance === 'stored-track' &&
        !c.series.heartRate &&
        !c.series.cadence && (
          <p>Select this activity in Find matching activities to check for enrichment.</p>
        )}
    </div>
  );
}

function RecordedRoute({ link }: { link: RaceLink }) {
  const { data, request } = useWorkspace();
  const [asset, setAsset] = useState<RaceAsset | null>(null),
    [point, setPoint] = useState(0),
    [error, setError] = useState('');
  const units = data.profile?.units ?? 'metric';
  const routeButton = useRef<HTMLButtonElement>(null);
  const showRoute = useCallback(async () => {
    try {
      setError('');
      setAsset(await request('race-analysis', 'recorded-route', { raceId: link.eventId }));
    } catch {
      setError('Could not load the recording. Try again.');
    }
  }, [request, link.eventId]);
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.get('route') !== '1' || !routeButton.current) return;
    url.searchParams.delete('route');
    history.replaceState(history.state, '', url);
    routeButton.current.focus();
    void showRoute();
  }, [showRoute]);
  return (
    <section className="race-analysis match-summary">
      <strong>Recorded · {link.recording ?? recordedRouteLabel(link.route?.source)}</strong>
      {link.route?.source !== 'course' && <MeasurementSummary link={link} />}
      {link.route?.source !== 'course' && (
        <Button variant="link" asChild>
          <a href={`/races?race=${link.eventId}&tab=analysis`}>Analyze recording</a>
        </Button>
      )}
      {link.route && (
        <Button
          ref={routeButton}
          variant="link"
          onClick={() => (asset ? setAsset(null) : void showRoute())}
        >
          {asset ? 'Hide recorded route' : 'View recorded route'}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
      {asset && asset.id === link.route?.assetId && (
        <>
          <p>
            {distance(asset.analysis.distanceMeters, units)} ·{' '}
            {elevationLabel(asset.analysis.ascentMeters, units)} ascent{' '}
            {asset.analysis.hasGaps && ' · Incomplete track'}
          </p>
          <CourseRoute
            track={asset.analysis}
            selected={point}
            onSelect={setPoint}
            units={units}
            stretch={null}
          />
        </>
      )}
    </section>
  );
}
