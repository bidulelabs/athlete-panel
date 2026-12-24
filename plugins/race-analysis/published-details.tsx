import {
  resultKeys,
  resultLabels,
  safeResultsUrl,
  type ResultEvidence,
  type ResultField,
  type RaceResultSummary,
} from '@athlete-panel/contracts';
import { clockText } from './history-filters';
import { outcomeLabels } from './race-review';

export function signedDifference(seconds: number) {
  return (seconds > 0 ? '+' : '') + String(Math.round(seconds)) + ' s';
}

export function factText(field: ResultField, value: string | number | null | undefined) {
  if (value == null) return 'Empty';
  if (field === 'officialSeconds') return clockText(Number(value));
  if (field === 'outcome' && value in outcomeLabels)
    return outcomeLabels[value as keyof typeof outcomeLabels];
  if (field === 'resultsUrl' && !safeResultsUrl(String(value))) return 'Hidden link';
  return String(value);
}

export function sourceName(source: ResultEvidence['source']) {
  return source === 'owner' ? 'Owner entry' : source.provider + ' · ' + source.kind;
}

export function SourceRecord({ entry }: { entry: ResultEvidence }) {
  const { source } = entry;
  return (
    <li>
      <strong>
        {entry.status === 'legacy'
          ? 'Earlier entry · source unknown'
          : sourceName(source) + ' · confirmed'}
      </strong>
      {source === 'owner' && entry.recordedOn && ' · ' + entry.recordedOn}
      {source !== 'owner' && (
        <div>
          <a href={source.url} target="_blank" rel="noreferrer">
            Published results
          </a>{' '}
          · {source.eventName} · {source.date} · {source.variant}
          {source.editionRef && ' · ' + source.editionRef} · Runner {source.runnerRef} · Checked{' '}
          {source.checkedOn}
        </div>
      )}
      <div>
        {resultKeys
          .filter((k) => entry.values[k] !== undefined)
          .map(
            (k) =>
              resultLabels[k] +
              ' ' +
              (entry.values[k] === null ? 'cleared' : factText(k, entry.values[k])),
          )
          .join(' · ')}
      </div>
    </li>
  );
}

type Details = Omit<RaceResultSummary, 'watch' | 'contextDigest' | 'designation'>;
const extra = [
  'starters',
  'finishers',
  'dnfs',
  'winnerGapSeconds',
  'raceScore',
  'scoreProvider',
  'distanceClass',
  'publishedDistanceMeters',
  'publishedAscentMeters',
] as const;
export function PublishedDetails({
  summary: r,
  history,
}: {
  summary: Details;
  history?: ResultEvidence[];
}) {
  const active = r.evidence ?? [];
  const entries = history ?? active;
  const stats = extra.filter((k) => r[k] != null);
  const links = new Map(
    active.flatMap((e) => (e.source === 'owner' ? [] : [[e.source.url, e.source.provider]])),
  );
  if (!history && r.resultsUrl && !links.has(r.resultsUrl))
    links.set(r.resultsUrl, 'Official results');
  if (!entries.length && !stats.length && !links.size) return null;
  return (
    <section className="race-source" aria-label="Published result">
      {!history && (
        <p className="race-ranks">
          {[
            ['overall', r.overallRank, r.overallFieldSize, 'overall'],
            ['gender', r.genderRank, r.genderFieldSize, r.genderLabel ?? 'gender'],
            ['category', r.categoryRank, r.categoryFieldSize, r.categoryLabel ?? 'category'],
          ]
            .filter(([, rank, size]) => rank != null || size != null)
            .map(([key, rank, size, label]) => (
              <span key={key}>
                {rank ?? '—'}
                {size != null && ' of ' + size} {label}
              </span>
            ))}
        </p>
      )}
      {links.size > 0 && (
        <p className="race-ranks">
          {Array.from(links, ([url, label]) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              {label} ↗
            </a>
          ))}
        </p>
      )}
      <details>
        <summary>Published details and sources</summary>
        {stats.length > 0 && (
          <dl className="race-metrics race-review-facts">
            {stats.map((k) => (
              <div key={k}>
                <dt>{resultLabels[k]}</dt>
                <dd>{r[k]}</dd>
              </div>
            ))}
          </dl>
        )}
        {r.discrepancies?.map((message) => (
          <p key={message} className="race-hint">
            {message}
          </p>
        ))}
        {entries.length > 0 && (
          <>
            <h3>{history ? 'Source history · newest first' : 'Current sources'}</h3>
            <ol>
              {entries.map((entry, i) => (
                <SourceRecord key={i} entry={entry} />
              ))}
            </ol>
          </>
        )}
      </details>
    </section>
  );
}
