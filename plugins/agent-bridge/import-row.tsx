'use client';
import { Checkbox, dateLabel } from '@athlete-panel/ui';
import {
  resultLabels,
  safeResultsUrl,
  activityProviderLabel,
  recordedRouteLabel,
  type ImportChoice,
  type ImportView,
  type PublishedSource,
  type ResultField,
} from '@athlete-panel/contracts';
import { resultDiscrepancies } from '../training/public/shared';

export type Choice = ImportChoice & { included: boolean };
export const ready = (row: ImportView) => row.group === 'new' || row.group === 'matched';
export const canSelect = (row: ImportView) =>
  ready(row) || (row.group === 'attention' && row.identity === 'confirm');
export const emptyChoice = (row: ImportView): Choice => ({
  ref: row.request.ref,
  confirmIdentity: false,
  confirmFacts: false,
  keepFields: [],
  replaceFields: [],
  includeTrack: false,
  included: ready(row),
});
export const keeping = (choice: Choice, row: ImportView) =>
  row.changed.every((k) => choice.keepFields.includes(k));
export const noRecordingChange = (choice: Choice, row: ImportView) =>
  !row.operations.includes('link') ||
  (!choice.includeTrack &&
    !!row.recording?.expectedLinkRevision &&
    row.recording.activityId === row.request.link?.activityId);
function time(seconds: number) {
  const units = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    Math.floor(seconds) % 60,
  ];
  return units.map((n, i) => String(n).padStart(i ? 2 : 1, '0')).join(':');
}
function display(field: ResultField, value: unknown) {
  if (value == null) return 'None';
  if (field === 'resultsUrl') return safeResultsUrl(String(value)) ?? 'Link withheld';
  if (field === 'officialSeconds' && typeof value === 'number') return time(value);
  if (field === 'outcome')
    return String(value)
      .replace(/([A-Z])/g, ' $1')
      .toLowerCase();
  return String(value);
}
function sourceName(source: PublishedSource | 'owner') {
  return source === 'owner'
    ? 'Owner supplied'
    : source.provider +
        ' · runner ' +
        source.runnerRef +
        ' · ' +
        source.variant +
        (source.editionRef ? ' · edition ' + source.editionRef : '') +
        ' · checked ' +
        source.checkedOn;
}

function Official({
  row,
  choice,
  update,
  readOnly,
}: {
  row: ImportView;
  choice: Choice;
  update: (patch: Partial<Choice>) => void;
  readOnly: boolean;
}) {
  const result = row.request.result!;
  const { source } = result;
  const discrepancies = readOnly
    ? row.discrepancies
    : row.current?.discrepancies &&
      resultDiscrepancies({
        ...row.current,
        ...Object.fromEntries(
          row.changed
            .filter((k) => !choice.keepFields.includes(k))
            .map((k) => [k, result.values[k]]),
        ),
      });
  return (
    <div className="import-official">
      <strong>Official result</strong>
      <p>{sourceName(source)}</p>
      {source !== 'owner' && (
        <>
          <p>
            {source.eventName} · {source.date}
          </p>
          <p>
            {row.designatesSource ? 'Select source · ' : ''}
            {source.url}
          </p>
        </>
      )}
      {discrepancies?.map((issue) => (
        <p role="status" key={issue}>
          {issue}
        </p>
      ))}
      {!row.changed.length && <p>No official fields to update.</p>}
      {row.changed.map((field) => {
        const previous = row.current?.evidence?.find((e) => e.values[field] !== undefined);
        const keep = choice.keepFields.includes(field);
        const before =
          field === 'resultsUrl' && row.current?.resultsUrlWithheld
            ? 'Previous link withheld'
            : display(field, row.current?.[field]);
        return (
          <div key={field} className="import-fact">
            <div>
              {resultLabels[field]} · {before} →{' '}
              <strong>
                {keep && readOnly ? 'Keep saved value' : display(field, result.values[field])}
              </strong>
              {previous && (
                <p className="import-note">
                  Saved source · {sourceName(previous.source)} · {previous.status}
                </p>
              )}
            </div>
            {!readOnly && row.conflicts.includes(field) && (
              <label>
                <span className="import-note">Resolve {resultLabels[field]}</span>
                <select
                  aria-label={'Resolve ' + resultLabels[field] + ' for ' + row.title}
                  data-unanswered={!keep && !choice.replaceFields.includes(field) ? '' : undefined}
                  value={keep ? 'keep' : choice.replaceFields.includes(field) ? 'use' : ''}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    update({
                      keepFields: [
                        ...choice.keepFields.filter((k) => k !== field),
                        ...(value === 'keep' ? [field] : []),
                      ],
                      replaceFields: [
                        ...choice.replaceFields.filter((k) => k !== field),
                        ...(value === 'use' ? [field] : []),
                      ],
                      confirmFacts: false,
                    });
                  }}
                >
                  <option value="">Choose…</option>
                  <option value="keep">Keep saved</option>
                  <option value="use">
                    {result.values[field] === null ? 'Clear saved value' : 'Use proposed'}
                  </option>
                </select>
              </label>
            )}
          </div>
        );
      })}
      {!readOnly && !keeping(choice, row) && (
        <label className="checkbox-row">
          <Checkbox
            data-unanswered={choice.confirmFacts ? undefined : ''}
            checked={choice.confirmFacts}
            aria-label={'Confirm official facts for ' + row.title}
            onCheckedChange={(v) => update({ confirmFacts: v === true })}
          />
          {source === 'owner'
            ? 'I confirm these official facts and any replacements.'
            : 'I confirm the runner, edition, source and selected official facts.'}
        </label>
      )}
    </div>
  );
}

export function ImportRow({
  row,
  choice,
  update,
  readOnly,
  open,
  onToggle,
  undone,
  raceAnalysisEnabled,
}: {
  raceAnalysisEnabled: boolean;
  row: ImportView;
  choice: Choice;
  update: (patch: Partial<Choice>) => void;
  readOnly: boolean;
  open: boolean;
  onToggle: () => void;
  undone: boolean;
}) {
  const { create, link, result, raceId } = row.request;
  const candidate = row.candidate;
  const editable = !readOnly && canSelect(row);
  const status = readOnly
    ? undone && row.decision === 'applied'
      ? 'Undone'
      : {
          selected: row.chosen ? 'Selected' : 'Not saved',
          applied: 'Saved',
          unchanged: 'Unchanged',
          skipped: 'Skipped',
          unresolved: 'Excluded',
        }[row.decision]
    : undefined;
  const note = [
    create?.raceType,
    create?.variant,
    create?.editionId,
    create?.distanceMeters != null ? create.distanceMeters / 1000 + ' km' : null,
    create?.ascentMeters != null ? create.ascentMeters + ' m climb' : null,
  ].filter(Boolean);
  const watch = candidate
    ? [
        candidate.provider === 'manual' ? 'Manual' : activityProviderLabel(candidate.provider),
        candidate.startedAt?.replace('T', ' ').replace(/\.000Z$/, ' UTC'),
        candidate.distanceMeters != null
          ? (candidate.distanceMeters / 1000).toFixed(2) + ' km'
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Unavailable';
  const trackChoice = ['download', 'local', 'attempt'].includes(row.track);
  const hasFacts = result && !keeping(choice, row);
  return (
    <article className="import-race">
      <div className="import-line">
        {editable && (
          <Checkbox
            aria-label={'Include ' + row.title}
            checked={choice.included}
            onCheckedChange={(v) => update({ included: v === true })}
          />
        )}
        <details open={open}>
          <summary
            onClick={(e) => {
              e.preventDefault();
              onToggle();
            }}
          >
            <span>
              <strong>{row.title}</strong>
              <span className="import-note">
                {[
                  dateLabel(row.date, { day: 'numeric', month: 'short', year: 'numeric' }),
                  ...note,
                ].join(' · ')}
              </span>
              <span>
                {readOnly && !row.chosen
                  ? 'No changes'
                  : [
                      create && 'New race',
                      link && !noRecordingChange(choice, row) && 'Link recording',
                      hasFacts && 'Record result',
                      choice.includeTrack && trackChoice && 'Save GPS',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'No changes'}
              </span>
              {!readOnly &&
                choice.included &&
                ((row.identity === 'confirm' && !choice.confirmIdentity) ||
                  (hasFacts && !choice.confirmFacts)) && (
                  <span className="import-note">Confirmation needed</span>
                )}
            </span>
            {status && <strong className="import-status">{status}</strong>}
          </summary>
          <div className="import-detail">
            <p>{row.request.evidence}</p>
            {create?.sourceUrl && (
              <p>
                Event source · {safeResultsUrl(create.sourceUrl) ?? 'Link withheld'}
                {create.sourceDate ? ' · ' + create.sourceDate : ''}
              </p>
            )}
            {row.reasons.map((reason, i) => (
              <p key={i}>{reason}</p>
            ))}
            {link && (
              <div>
                <strong>Recording</strong>
                <p>
                  {row.recording?.recording ?? 'No recording'} → {watch}
                </p>
                {candidate && <p className="import-note">{candidate.reasons.join(' · ')}</p>}
                {row.recording?.route && (
                  <p>Current route · {recordedRouteLabel(row.recording.route)}</p>
                )}
                {candidate?.garminGps && <p>{candidate.garminGps.reason}</p>}
                {editable && trackChoice ? (
                  <label className="checkbox-row">
                    <Checkbox
                      checked={choice.includeTrack}
                      aria-label={'Include GPS for ' + row.title}
                      onCheckedChange={(v) => update({ includeTrack: v === true })}
                    />
                    {row.track === 'local'
                      ? 'Save the local GPS track'
                      : row.track === 'attempt'
                        ? 'Try Garmin for GPS'
                        : 'Download GPS from Garmin'}
                  </label>
                ) : (
                  <p>
                    {readOnly && !row.chosen
                      ? 'No GPS change'
                      : row.track === 'existing'
                        ? 'Keep saved route'
                        : row.track === 'local'
                          ? 'Save local track, no download'
                          : row.chosen?.includeTrack
                            ? 'Download GPS from Garmin'
                            : 'No GPS download'}
                  </p>
                )}
              </div>
            )}
            {row.watchSeconds != null && (
              <p>
                <strong>Watch time</strong> · {time(row.watchSeconds)}
              </p>
            )}
            {result && <Official row={row} choice={choice} update={update} readOnly={!editable} />}
            {row.dependencies.map((d) => (
              <p className="import-note" key={d}>
                {d}
              </p>
            ))}
            {editable && row.identity === 'confirm' && (
              <label className="checkbox-row">
                <Checkbox
                  data-unanswered={choice.confirmIdentity ? undefined : ''}
                  checked={choice.confirmIdentity}
                  aria-label={'Confirm identity for ' + row.title}
                  onCheckedChange={(v) => update({ confirmIdentity: v === true })}
                />
                I checked this {create ? 'distinct start, ' : ''}course, recording and any
                replacements.
              </label>
            )}
            {raceAnalysisEnabled && row.identity === 'blocked' && (
              <p>
                <a
                  href={raceId ? '/races?race=' + raceId + '&tab=overview' : '/races?history=1'}
                  target="_blank"
                  rel="noreferrer"
                >
                  Check {row.title} in Races (new tab)
                </a>
              </p>
            )}
          </div>
        </details>
      </div>
    </article>
  );
}
