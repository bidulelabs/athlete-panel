'use client';
import { useState, useEffect } from 'react';
import { Button, NativeSelect, useWorkspace, dateLabel, duration } from '@athlete-panel/ui';
import type { FuelingReview, FuelingQuery, FuelingSession } from '@athlete-panel/contracts';
import { ToleranceBadge } from '../athlete/public/client';
import { describeLimiters } from '../training/public/shared';
import { displayAmount } from './fueling';
import { usePendingRaces } from './history-pending';
import './fueling.css';

type Amount = NonNullable<FuelingSession['reported']>['fluid'];
function Quantity({ value: v }: { value?: Amount }) {
  if (!v) return <>—</>;
  if (v.total === null)
    return (
      <>
        {v.knownSubtotal === null
          ? 'Unknown'
          : displayAmount(v.knownSubtotal) + ' ' + v.unit + ' known'}
        {v.coverage === 'partial' && <small>Incomplete</small>}
      </>
    );
  return (
    <>
      {displayAmount(v.total)} {v.unit}
      {v.perHour !== null && (
        <small>
          {displayAmount(v.perHour)} {v.hourlyUnit}
        </small>
      )}
    </>
  );
}
const stomach = (s: FuelingSession) =>
  s.feedback?.stomach ? <ToleranceBadge tolerance={s.feedback.stomach} /> : <span>Unknown</span>;
function IntakeTable({ session: s }: { session: FuelingSession }) {
  return (
    <table className="fuel-intake">
      <thead>
        <tr>
          <th>Intake</th>
          <th>Planned</th>
          <th>Taken</th>
        </tr>
      </thead>
      <tbody>
        {s.items.map((i, n) => (
          <tr key={n}>
            <th scope="row">
              {i.productName}
              <small>
                {i.carbohydrateGrams == null
                  ? 'Carbs unknown'
                  : i.carbohydrateGrams + ' g per serving'}
                {i.fluidMillilitres != null && ' · ' + i.fluidMillilitres + ' ml'}
                {i.sodiumMilligrams != null && ' · ' + i.sodiumMilligrams + ' mg sodium'}
              </small>
            </th>
            <td>
              {i.unplanned
                ? 'Not planned'
                : i.plannedServings === null
                  ? 'Unknown'
                  : i.plannedServings + ' servings'}
            </td>
            <td>{i.takenServings === null ? 'Unknown' : i.takenServings + ' servings'}</td>
          </tr>
        ))}
        <tr>
          <th scope="row">Plain water</th>
          <td>Not planned</td>
          <td>{s.waterMillilitres === null ? 'Unknown' : s.waterMillilitres + ' ml'}</td>
        </tr>
        {(['carbohydrate', 'fluid', 'sodium'] as const).map((key) =>
          key === 'sodium' &&
          s.planned?.sodium.knownSubtotal == null &&
          s.reported?.sodium.knownSubtotal == null ? null : (
            <tr key={key}>
              <th scope="row">
                {{ carbohydrate: 'Carbohydrate', fluid: 'Fluid', sodium: 'Sodium' }[key]}
              </th>
              <td>
                <Quantity value={s.planned?.[key]} />
              </td>
              <td>
                <Quantity value={s.reported?.[key]} />
              </td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
}
function temperature(s: FuelingSession) {
  const t = s.conditions?.observations.find(
    (o) => !o.stale && o.values.temperature && o.values.coverage.kind === 'effort',
  )?.values.temperature;
  return s.temperature && t
    ? (s.temperature === 'warm' ? 'Warm' : 'Mild') + ' · ' + t.value + ' °' + t.unit
    : 'Temperature unknown';
}
function Detail({ session: s }: { session: FuelingSession }) {
  const d = s.conditions?.device;
  return (
    <>
      <p className="fuel-facts">
        {dateLabel(s.date)} ·{' '}
        {s.durationSeconds
          ? duration(s.durationSeconds) + ' · ' + s.timeSource
          : 'Duration unknown'}{' '}
        {stomach(s)}
      </p>
      {!s.reported && <p>No intake reported</p>}
      <IntakeTable session={s} />
      {s.lesson && <p className="race-rehearsal-lesson">{s.lesson}</p>}
      <details>
        <summary>
          {s.conditionNote || 'Conditions and effort'}
          {!s.conditionNote && ' · ' + temperature(s)}
        </summary>
        <p>
          {s.terrain ?? 'Terrain unknown'} · Reported effort{' '}
          {s.feedback?.effort != null
            ? s.feedback.effort + ' (' + s.feedback.scale + ')'
            : 'unknown'}
        </p>
        <p>
          Reported limitations ·{' '}
          {s.feedback?.limiters ? describeLimiters(s.feedback.limiters) : 'No answer'}
        </p>
        {s.conditions?.heat?.map((h) => (
          <p key={h.id}>
            Heat limited effort ({h.source}) ·{' '}
            {h.limited === null ? 'Unknown' : h.limited ? 'Yes' : 'No'}
          </p>
        ))}
        {s.conditions?.observations.map((o) => {
          const v = o.values,
            c = v.coverage,
            t = v.temperature;
          return (
            <p key={o.id}>
              {o.source === 'report' ? 'Athlete report' : o.source + ' estimate'} ·{' '}
              {c.kind === 'effort'
                ? 'Whole effort'
                : c.kind === 'unknown'
                  ? 'Coverage unknown'
                  : c.kind === 'interval'
                    ? c.fromSeconds + '–' + c.toSeconds + ' s'
                    : c.fromSeconds + ' s'}
              {t && ' · ' + t.value + ' °' + t.unit}
              {v.surface && ' · ' + v.surface}
              {v.humidityPercent != null && ' · ' + v.humidityPercent + '% humidity'}
              {o.stale && ' · Outdated'}
            </p>
          );
        })}
        {d && (
          <p>
            Device · {d.min}–{d.max} °C · {duration(d.coveredSeconds)} covered · {d.gapCount} gaps
          </p>
        )}
        {s.conditions?.warnings.map((w, i) => (
          <p key={i}>{w}</p>
        ))}
        {!s.conditions?.observations.length && !d && <p>No measured conditions available.</p>}
        {s.plannedSeconds != null && s.plannedSeconds !== s.durationSeconds && (
          <p>Planned rates use {duration(s.plannedSeconds)} from the saved plan.</p>
        )}
      </details>
    </>
  );
}
function Rate({ value: v }: { value?: Amount }) {
  return v?.perHour == null ? (
    <span>—</span>
  ) : (
    <span>
      {displayAmount(v.perHour)} <small>{v.hourlyUnit}</small>
    </span>
  );
}
function Comparison({
  page,
  select,
  filter,
}: {
  page: FuelingReview;
  select: (id: string) => void;
  filter: (value: FuelingQuery['temperature']) => void;
}) {
  const measured = page.performance,
    change = measured?.result.pairs[0]?.rows.find((r) => r.metric === 'distance');
  return (
    <section>
      <div className="fuel-head">
        <h3>Similar sessions</h3>
        <NativeSelect
          aria-label="Temperature"
          value={page.fuelingEvidence.query.temperature ?? ''}
          onChange={(e) => filter((e.target.value as FuelingQuery['temperature']) || undefined)}
        >
          <option value="">All temperatures</option>
          <option value="warm">Warm · ≥20 °C</option>
          <option value="mild">Mild · &lt;20 °C</option>
        </NativeSelect>
      </div>
      <p className="race-hint" aria-live="polite">
        {page.included} of {page.sessions.length} sessions · Duration within 10%
      </p>
      <div className="fuel-columns fuel-caption">
        <span>Session</span>
        <span>Carbs</span>
        <span>Fluid</span>
        <span>Stomach</span>
      </div>
      {page.sessions
        .filter((s) => !s.excluded)
        .map((s) => (
          <button
            type="button"
            key={s.id}
            className="fuel-columns"
            aria-pressed={s.id === page.focusId}
            onClick={() => select(s.id)}
          >
            <span>
              {s.title}
              <small>
                {dateLabel(s.date, { day: 'numeric', month: 'short' })} ·{' '}
                {duration(s.durationSeconds!)} · {temperature(s)}
              </small>
            </span>
            <Rate value={s.reported?.carbohydrate} />
            <Rate value={s.reported?.fluid} />
            {stomach(s)}
          </button>
        ))}
      {!page.included && <p>No sessions match this comparison.</p>}
      <details>
        <summary>{page.excluded} excluded · How we compared</summary>
        {page.sessions
          .filter((s) => s.excluded)
          .map((s) => (
            <p key={s.id}>
              {s.title} · {s.date} · {s.excluded}
            </p>
          ))}
        {page.limitations.map((l) => (
          <p key={l}>{l}</p>
        ))}
        {measured && (
          <p>
            Recorded distance ·{' '}
            {change?.delta != null
              ? displayAmount(change.delta) + ' m difference'
              : 'Insufficient coverage'}{' '}
            · <a href={measured.ownerPath}>Review equal time comparison</a>
          </p>
        )}
      </details>
    </section>
  );
}
export function FuelingPanel({
  raceId,
  initialId,
  onEdit,
}: {
  raceId: string;
  initialId?: string;
  onEdit?: (id: string) => void;
}) {
  const { request, data } = useWorkspace();
  const [query, setQuery] = useState<FuelingQuery>({ raceId, focusId: initialId });
  const [page, setPage] = useState<FuelingReview>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    const target =
      query.focusId &&
      ![...data.rehearsals, ...data.raceReviews].some((s) => s.id === query.focusId)
        ? { ...query, focusId: initialId }
        : query;
    setFailed(false);
    request('race-analysis', 'fueling-review', target).then(
      (result) => {
        if (current) setPage(result);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [query, request, retry, data, initialId]);
  const s = page?.sessions.find((row) => row.id === page.focusId);
  if (failed)
    return (
      <p role="alert">
        Could not load intake.{' '}
        <Button variant="outline" onClick={() => setRetry(retry + 1)}>
          Try again
        </Button>
      </p>
    );
  if (!page) return <p role="status">Reading reported intake…</p>;
  if (!s) return <p>No reported sessions yet.</p>;
  const select = (focusId: string) => setQuery({ ...query, focusId });
  return (
    <div className="fuel-review">
      <p>{page.observation}</p>
      <div className="fuel-grid">
        <div className="fuel-detail">
          <div className="fuel-head">
            <NativeSelect
              aria-label="Intake session"
              value={s.id}
              onChange={(e) => select(e.target.value)}
            >
              {page.sessions.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.title} · {row.date}
                </option>
              ))}
            </NativeSelect>
            {s.source === 'rehearsal' && onEdit ? (
              <Button
                variant="outline"
                aria-label={'Edit fueling rehearsal of ' + s.title}
                onClick={() => onEdit(s.id)}
              >
                Edit
              </Button>
            ) : s.source === 'review' && s.parentId !== raceId ? (
              <a href={'/races?race=' + s.parentId + '&tab=review'}>Race Review</a>
            ) : null}
          </div>
          <Detail session={s} />
        </div>
        <Comparison
          page={page}
          select={select}
          filter={(temperature) => setQuery({ ...query, temperature })}
        />
      </div>
    </div>
  );
}

export function PendingTrial({ raceId }: { raceId: string }) {
  const { navigate } = useWorkspace();
  const pending = usePendingRaces(raceId);
  return pending.items
    ?.get(raceId)
    ?.filter((p) => p.kinds.includes('rehearsal'))
    .map((p) => (
      <div className="fuel-head fuel-pending" key={p.id}>
        <div>
          <strong>{p.title ?? 'Fueling rehearsal'}</strong>
          <p>Awaiting approval · One workout · Untested amount</p>
        </div>
        <Button
          variant="outline"
          onClick={() => navigate('/agent?proposal=' + p.id + '&returnRace=' + raceId)}
        >
          Review proposal
        </Button>
      </div>
    ));
}
