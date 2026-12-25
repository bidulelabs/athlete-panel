import { Button, Input, NativeSelect } from '@athlete-panel/ui';
import {
  raceHistoryQuerySchema,
  raceTypeLabels,
  raceTypes,
  type RaceHistoryQuery,
} from '@athlete-panel/contracts';
import { useState, type FormEvent } from 'react';

export const resultNames = { finished: 'Finished', dnf: 'DNF', dns: 'DNS', unknown: 'No result' };
export const unitMeters = (units: string) => (units === 'imperial' ? 1609.344 : 1000);
export const asMeters = (value: string, units: string) =>
  value ? Math.round(Number(value) * unitMeters(units)) : undefined;
export function clockText(seconds: number | null, pace = false) {
  if (seconds === null) return '—';
  const s = Math.round(seconds);
  const pad = (v: number) => String(v).padStart(2, '0');
  return (
    (pace ? '' : Math.floor(s / 3600) + ':') +
    (pace ? Math.floor(s / 60) : pad(Math.floor(s / 60) % 60)) +
    ':' +
    pad(s % 60)
  );
}

export function HistoryFilters({
  query,
  years,
  units,
  onApply,
}: {
  query: RaceHistoryQuery;
  years: number[];
  units: string;
  onApply: (value: RaceHistoryQuery) => void;
}) {
  const [error, setError] = useState('');
  const unit = units === 'imperial' ? 'mi' : 'km';
  const length = (value?: number) =>
    value === undefined ? '' : String(Number((value / unitMeters(units)).toFixed(4)));
  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (key: string) => String(form.get(key) ?? '');
    const from = get('from') || undefined,
      to = get('to') || undefined;
    const parsed = raceHistoryQuerySchema.safeParse({
      ...query,
      year: from || to || get('year') === 'all' ? 'all' : Number(get('year')),
      type: get('type') || undefined,
      status: get('status') || undefined,
      search: get('search') || undefined,
      from,
      to,
      minMeters: asMeters(get('min'), units),
      maxMeters: asMeters(get('max'), units),
      sort: get('sort'),
      direction: get('direction'),
      missing: get('missing') || undefined,
      alsoMissing: get('missing') === query.missing ? query.alsoMissing : undefined,
      bestOnly: form.has('bestOnly') || undefined,
      page: 1,
    });
    if (!parsed.success) {
      setError('Check your date and distance ranges.');
      return;
    }
    setError('');
    onApply(parsed.data);
  }
  return (
    <form className="rh-filters" onSubmit={apply}>
      <label>
        Race name
        <Input
          name="search"
          defaultValue={query.search}
          maxLength={160}
          placeholder="Search races"
          type="search"
        />
      </label>
      <label>
        Season
        <NativeSelect name="year" defaultValue={query.year}>
          <option value="all">All years</option>
          {years.map((year) => (
            <option key={year}>{year}</option>
          ))}
        </NativeSelect>
      </label>
      <label>
        Race type
        <NativeSelect name="type" defaultValue={query.type}>
          <option value="">All types</option>
          {raceTypes.map((type) => (
            <option key={type} value={type}>
              {raceTypeLabels[type]}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label>
        Outcome
        <NativeSelect name="status" defaultValue={query.status}>
          <option value="">All outcomes</option>
          {Object.entries(resultNames).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label>
        Missing
        <NativeSelect name="missing" defaultValue={query.missing}>
          <option value="">Show all</option>
          <option value="any">Any record</option>
          <option value="result">Result</option>
          <option value="review">Review</option>
          {!query.hideActivities && <option value="activity">Activity</option>}
          {!query.hideActivities && <option value="route">GPS track</option>}
        </NativeSelect>
      </label>
      <Button type="submit">Apply filters</Button>
      <details
        open={
          !!(
            query.from ||
            query.to ||
            query.minMeters !== undefined ||
            query.maxMeters !== undefined ||
            query.bestOnly
          )
        }
      >
        <summary>Dates, distance and sorting</summary>
        <div className="rh-more">
          <label>
            From
            <Input name="from" type="date" defaultValue={query.from} />
          </label>
          <label>
            Through
            <Input name="to" type="date" defaultValue={query.to} />
          </label>
          <label>
            Min. {unit}
            <Input
              name="min"
              type="number"
              step="any"
              min="0"
              defaultValue={length(query.minMeters)}
            />
          </label>
          <label>
            Max. {unit}
            <Input
              name="max"
              type="number"
              step="any"
              min="0"
              defaultValue={length(query.maxMeters)}
            />
          </label>
          <label>
            Sort by
            <NativeSelect name="sort" defaultValue={query.sort}>
              <option value="date">Date</option>
              <option value="time">Time</option>
              <option value="distance">Recorded distance</option>
            </NativeSelect>
          </label>
          <label>
            Order
            <NativeSelect name="direction" defaultValue={query.direction}>
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </NativeSelect>
          </label>
          <label className="checkbox-row">
            <input type="checkbox" name="bestOnly" defaultChecked={query.bestOnly} />
            Best times only
          </label>
        </div>
        <p>
          Custom dates override the season. Distances use recordings. Bests compare confirmed
          editions in the shared history.
        </p>
      </details>
      {query.alsoMissing?.length && (
        <p>
          Also missing {query.alsoMissing.join(', ')}. Choose “Show all” to clear the missing
          filters.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
