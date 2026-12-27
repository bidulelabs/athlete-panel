import { useEffect, useState } from 'react';
import { ArrowUp, ArrowDown, X, Plus } from 'lucide-react';
import { Button, Input, dateLabel, useWorkspace } from '@athlete-panel/ui';
import { raceTypeLabels, type ComparisonOptions } from '@athlete-panel/contracts';
import { displayUnits, type TraceUnits } from './trace-display';
import { resultNames } from './history-filters';

export type Choice = ComparisonOptions['selected'];
export const raceDate = (r: Choice) =>
  dateLabel(r.date, { day: 'numeric', month: 'short', year: 'numeric' });
export function description(r: Choice, u: TraceUnits) {
  return [
    raceTypeLabels[r.type],
    r.distanceMeters == null ? 'Distance unknown' : u.distance(r.distanceMeters),
    r.ascentMeters == null
      ? 'Ascent unknown'
      : u.value('elevation', r.ascentMeters) + ' ' + u.labels.elevation + ' ascent',
  ].join(' · ');
}
function Facts({ race, units }: { race: Choice; units: TraceUnits }) {
  return (
    <div>
      <strong>{race.title}</strong> · {raceDate(race)}
      <small>
        {description(race, units)} · {resultNames[race.status]}
      </small>
      <small>
        {race.available.join(' · ') || 'No timing available'}
        {race.distanceSource && ' · ' + race.distanceSource + ' distance'}
      </small>
    </div>
  );
}
export function ComparisonPicker({
  seed,
  initial,
  baseline,
  run,
  cancel,
}: {
  seed: string;
  initial: Choice[];
  baseline: string;
  run: (ids: string[], baseline: string) => void;
  cancel?: () => void;
}) {
  const { request, data } = useWorkspace();
  const units = displayUnits(data.profile?.units === 'imperial');
  const [selected, setSelected] = useState(initial);
  const [base, setBase] = useState(baseline);
  const [page, setPage] = useState(1);
  const [search, filter] = useState('');
  const [attempt, retry] = useState(0);
  const [options, setOptions] = useState<ComparisonOptions>();
  const [failed, fail] = useState(false);
  const anchor = base || selected[0]?.id || seed;
  useEffect(() => {
    let active = true;
    const timer = setTimeout(
      () =>
        void request('race-analysis', 'race-comparison-options', { raceId: anchor, search, page })
          .then((result) => {
            if (!active) return;
            setOptions(result);
            setSelected((current) => (current.length ? current : [result.selected]));
          })
          .catch(() => {
            if (active) fail(true);
          }),
      search ? 200 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [request, anchor, page, search, attempt]);
  function reset() {
    setPage(1);
    setOptions(undefined);
    fail(false);
    retry((n) => n + 1);
  }
  function move(i: number, direction: number) {
    const next = selected.slice();
    next.splice(i + direction, 0, ...next.splice(i, 1));
    setSelected(next);
  }
  const choices = options?.options.filter((r) => !selected.some((s) => s.id === r.id));
  return (
    <section className="rc-picker" aria-label="Select races">
      <div className="rc-line">
        <h2>Selected races</h2>
        <div className="rc-controls">
          {cancel && (
            <Button variant="ghost" onClick={cancel}>
              Cancel
            </Button>
          )}
          <Button
            disabled={!base || selected.length < 2}
            onClick={() =>
              run(
                selected.map((r) => r.id),
                base,
              )
            }
          >
            Compare races
          </Button>
        </div>
      </div>
      {selected.map((r, i) => (
        <div className="rc-choice" key={r.id}>
          <Facts race={r} units={units} />
          <div className="rc-controls">
            <label>
              <input
                type="radio"
                name="baseline"
                checked={r.id === base}
                aria-label={'Baseline ' + raceDate(r)}
                onChange={() => {
                  setBase(r.id);
                  reset();
                }}
              />{' '}
              Baseline
            </label>
            <Button
              variant="ghost"
              size="icon"
              aria-label={'Move ' + raceDate(r) + ' up'}
              disabled={!i}
              onClick={() => move(i, -1)}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={'Move ' + raceDate(r) + ' down'}
              disabled={i === selected.length - 1}
              onClick={() => move(i, 1)}
            >
              <ArrowDown />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={'Remove ' + raceDate(r)}
              disabled={selected.length === 1}
              onClick={() => {
                setSelected(selected.filter((s) => s !== r));
                if (base === r.id) {
                  setBase('');
                  reset();
                }
              }}
            >
              <X />
            </Button>
          </div>
        </div>
      ))}
      {!base && <p role="status">Choose a new baseline to compare.</p>}
      {selected.length < 6 ? (
        <>
          <div className="rc-line">
            <h2>Add a race</h2>
            <Input
              type="search"
              aria-label="Search races"
              placeholder="Search races"
              value={search}
              maxLength={100}
              onChange={(e) => {
                filter(e.target.value);
                reset();
              }}
            />
          </div>
          {failed ? (
            <p role="alert">
              Couldn’t load races.{' '}
              <Button variant="outline" onClick={reset}>
                Retry
              </Button>
            </p>
          ) : !options ? (
            <p role="status">Loading races…</p>
          ) : (
            <>
              {!choices?.length && <p role="status">No other races found on this page.</p>}
              {choices?.map((r) => (
                <div className="rc-choice" key={r.id}>
                  <div>
                    <Facts race={r} units={units} />
                    <small>{r.reasons.join(' · ')}</small>
                  </div>
                  <Button
                    variant="outline"
                    aria-label={'Add ' + r.title + ' ' + raceDate(r)}
                    onClick={() => {
                      setSelected([...selected, r]);
                      window.scrollTo(0, 0);
                    }}
                  >
                    <Plus /> Add
                  </Button>
                </div>
              ))}
              {options.pages > 1 && (
                <div className="rc-controls">
                  {[-1, 1].map((n) => (
                    <Button
                      variant="outline"
                      key={n}
                      disabled={n === 1 ? page >= options.pages : page <= 1}
                      onClick={() => {
                        setPage(page + n);
                        setOptions(undefined);
                      }}
                    >
                      {n === 1 ? 'Next' : 'Previous'}
                    </Button>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <p>Up to six races per comparison.</p>
      )}
    </section>
  );
}
