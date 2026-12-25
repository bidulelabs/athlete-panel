import type { RaceHistoryResult } from '@athlete-panel/contracts';
import { Button, distance, duration } from '@athlete-panel/ui';
import { elevation } from '@athlete-panel/ui/format';
import { clockText } from './history-filters';

export const sources = { watch: 'Watch', owner: 'Owner', official: 'Official', manual: 'Manual' };
const needs = {
  result: 'result',
  activity: 'activity',
  route: 'GPS track',
  any: 'information',
  review: 'review',
};
type Props = {
  result: RaceHistoryResult;
  units: string;
  season?: boolean;
  onFilter?: (path: string, focus: string) => void;
};
export function Totals({ result, units, season = false, onFilter }: Props) {
  const t = season ? result.seasonTotals : result.totals;
  const recorded = t.recorded,
    manual = t.manual;
  const ascent = (value: number | null) => (value === null ? '—' : elevation(value, units));
  const fields = [
    ['activity', 'Activities linked', t.coverage?.activities, 'Link a recording or add a file.'],
    ['result', 'Results recorded', t.coverage?.results, 'Enter a finish, DNF or DNS.'],
    [
      'route',
      'Recorded GPS tracks',
      t.coverage?.tracks,
      'Check the linked run or upload a GPX or FIT.',
    ],
  ] as const;
  const { incomplete, missingPaths } = result;
  return (
    <section aria-label={season ? 'Period totals' : 'Filtered totals'} className="rh-summary">
      <dl>
        <div>
          <dt>Race entries</dt>
          <dd>{t.events}</dd>
        </div>
        {recorded ? (
          <>
            <div>
              <dt>Recorded duration</dt>
              <dd>{duration(recorded.durationSeconds.value)}</dd>
              <small>
                {recorded.durationSeconds.count}/{recorded.recordings} recordings
              </small>
            </div>
            <div>
              <dt>Recorded distance</dt>
              <dd>{distance(recorded.distanceMeters.value, units)}</dd>
              <small>
                {recorded.distanceMeters.count}/{recorded.recordings} recordings
              </small>
            </div>
            <div>
              <dt>Recorded ascent</dt>
              <dd>{ascent(recorded.ascentMeters.value)}</dd>
              <small>
                {recorded.ascentMeters.count}/{recorded.recordings} recordings
              </small>
            </div>
          </>
        ) : (
          <div>
            <dt>Recordings</dt>
            <dd>Not shared</dd>
          </div>
        )}
      </dl>
      <div className="rh-coverage">
        {fields.map(([field, label, coverage]) => {
          if (!coverage) return null;
          const link = missingPaths?.[field];
          const id = 'missing-' + field;
          const text = (
            <>
              {label}{' '}
              <strong>
                {coverage.count}/{coverage.eligible}
              </strong>
            </>
          );
          return link && onFilter ? (
            <button type="button" key={field} id={id} onClick={() => onFilter(link, id)}>
              {text} <span>Show {coverage.eligible - coverage.count} missing</span>
            </button>
          ) : (
            <span key={field}>{text}</span>
          );
        })}
      </div>
      <div className="rh-disclosures">
        <details>
          <summary>Outcomes &amp; time sources</summary>
          <p>
            <strong>{t.starts} confirmed starts</strong> = {t.finished} finishes + {t.dnf} DNF ·{' '}
            {t.dns} DNS · {t.unknown} unknown outcomes
          </p>
          <p>
            A saved finish, DNF or DNS counts as a result. A linked run alone doesn’t confirm a
            start.
          </p>
          {recorded && (
            <p>
              Activities and GPS tracks exclude DNS and unshared recordings. A watch summary
              supplies measurements. An uploaded GPS path can stand alone. A planned course copy
              doesn’t count as a recorded track. Each run counts once in volume, including partial
              DNFs.
            </p>
          )}
          {manual && manual.recordings > 0 && (
            <p>
              Manual workouts ({manual.recordings}) · {clockText(manual.durationSeconds.value)} ·{' '}
              {distance(manual.distanceMeters.value, units)} · {ascent(manual.ascentMeters.value)}{' '}
              ascent. Listed separately from recorded volume.
            </p>
          )}
          {t.reportedPartialMeters && (
            <p>
              Owner-reported DNF distance · {distance(t.reportedPartialMeters.value, units)} (
              {t.reportedPartialMeters.count})
            </p>
          )}
          {Object.values(t.times).some((time) => time.count > 0) && (
            <>
              <p>
                Times displayed on rows, by source. An official time can replace the watch time
                here. Recorded duration above still includes that run.
              </p>
              <div className="rh-context">
                {(Object.keys(sources) as (keyof typeof sources)[])
                  .filter((s) => t.times[s].count)
                  .map((s) => (
                    <span key={s}>
                      {sources[s]} time · {clockText(t.times[s].value)} ({t.times[s].count})
                    </span>
                  ))}
              </div>
            </>
          )}
        </details>
        {onFilter && incomplete && incomplete.count > 0 && (
          <details>
            <summary>Complete missing information</summary>
            <p>
              {incomplete.count} {incomplete.count === 1 ? 'entry needs' : 'entries need'}{' '}
              attention. Review each race separately. Opening a list leaves saved data unchanged.
            </p>
            <ul>
              {incomplete.preview.map((r) => (
                <li key={r.id}>
                  <strong>{r.title}</strong> · {r.date} · Missing{' '}
                  {r.missing.map((f) => needs[f]).join(', ')}
                </li>
              ))}
            </ul>
            {incomplete.count > incomplete.preview.length && (
              <p>
                First {incomplete.preview.length} shown. Open a list below to see every matching
                race.
              </p>
            )}
            {fields.map(([field, , coverage, description]) => {
              const path = missingPaths?.[field],
                id = 'complete-' + field;
              return path && coverage ? (
                <div key={field} className="rh-next">
                  <Button variant="link" id={id} onClick={() => onFilter(path, id)}>
                    Missing {needs[field]} ({coverage.eligible - coverage.count})
                  </Button>
                  <span>{description}</span>
                </div>
              ) : null;
            })}
          </details>
        )}
      </div>
    </section>
  );
}
