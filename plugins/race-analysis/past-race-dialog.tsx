import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Checkbox,
  Input,
  NativeSelect,
  Modal,
  useWorkspace,
  calendarAddressForDate,
  distance,
  duration,
} from '@athlete-panel/ui';
import { elevation } from '@athlete-panel/ui/format';
import { raceHistoryPath, type SourceActivity } from '@athlete-panel/contracts';
import {
  inputRow,
  pastedRows,
  validateInput,
  type Fields,
  type ImportRow,
} from './past-race-input';
import './past-race.css';

type Start = { activity?: string; correction?: string };
type Props = { start: Start; close: () => void; changed: () => void; today: string };
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : 'Could not check the source. Try again.';
const labels = {
  new: 'New race',
  blocked: 'Blocked',
  ambiguous: 'Check identity',
  existing: 'Existing race',
};
function Source({ run }: { run: SourceActivity }) {
  const units = useWorkspace().data.profile?.units ?? 'metric';
  return (
    <span>
      <strong>{run.title}</strong>
      <br />
      {run.localDate} · {run.start} · {run.sport} · {distance(run.distanceMeters, units)} ·{' '}
      {run.ascentMeters == null ? 'Ascent unknown' : elevation(run.ascentMeters, units) + ' ascent'}{' '}
      · {duration(run.durationSeconds)}
    </span>
  );
}

function FieldsEditor({
  row,
  edit,
  today,
}: {
  row: ImportRow;
  edit: (row: ImportRow) => void;
  today: string;
}) {
  const f = row.fields;
  function field(
    key: keyof Fields,
    label: string,
    attrs: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) {
    return (
      <label>
        {label}
        <Input
          {...attrs}
          value={f[key] ?? ''}
          onChange={(e) => edit({ ...row, fields: { ...f, [key]: e.target.value } })}
        />
      </label>
    );
  }
  return (
    <div className="past-fields">
      {field('title', 'Race name', { maxLength: 255, placeholder: 'River trail' })}
      <label>
        Race type
        <NativeSelect
          value={f.type.toLowerCase()}
          onChange={(e) => edit({ ...row, fields: { ...f, type: e.target.value } })}
        >
          <option value="">Choose type</option>
          <option value="trail">Trail</option>
          <option value="road">Road</option>
        </NativeSelect>
      </label>
      {field('date', 'Race date', { type: 'date' })}
      {field('variant', 'Course variant', { maxLength: 120, placeholder: 'Optional' })}
      {field('km', 'Nominal distance (km)', { inputMode: 'decimal', placeholder: 'Unknown' })}
      {field('ascent', 'Ascent (m)', { inputMode: 'numeric', placeholder: 'Unknown' })}
      {field('url', 'Source URL', { type: 'url', placeholder: 'Optional · never opened' })}
      {field('edition', 'Edition ID', { maxLength: 120, placeholder: 'Optional' })}
      <label className="checkbox-row">
        <Checkbox
          checked={f.stageTotal.toLowerCase() === 'yes'}
          onCheckedChange={(v) =>
            edit({ ...row, fields: { ...f, stageTotal: v === true ? 'yes' : '' } })
          }
        />
        This row combines several stages
      </label>
      {f.date >= today && (
        <p>
          For today or later,{' '}
          <a target="_blank" rel="noopener noreferrer" href={calendarAddressForDate(f.date)}>
            add the race in Calendar
          </a>
          .
        </p>
      )}
    </div>
  );
}

function Saved({ row, undo }: { row: ImportRow; undo: () => void }) {
  const id = row.saved!.raceId;
  return (
    <div className="past-links">
      <a target="_blank" rel="noopener noreferrer" href={'/races?race=' + id + '&tab=overview'}>
        Overview
      </a>
      <a target="_blank" rel="noopener noreferrer" href={calendarAddressForDate(row.fields.date)}>
        Calendar
      </a>
      <a
        target="_blank"
        rel="noopener noreferrer"
        href={raceHistoryPath({ year: 'all', raceIds: [id] })}
      >
        History
      </a>
      <a
        target="_blank"
        rel="noopener noreferrer"
        href={raceHistoryPath({ year: 'all', raceIds: [id], missing: 'activity' })}
      >
        Link activity
      </a>
      <a
        target="_blank"
        rel="noopener noreferrer"
        href={'/races?race=' + id + '&tab=review&record=1'}
      >
        Record result
      </a>
      <Button variant="link" onClick={undo}>
        Undo creation
      </Button>
    </div>
  );
}

function ReviewRow({
  row,
  correct,
  save,
  skip,
  undo,
  choose,
}: {
  row: ImportRow;
  correct: () => void;
  save: () => void;
  skip: () => void;
  undo: () => void;
  choose: (id?: string) => void;
}) {
  const p = row.preview;
  const f = row.fields;
  const [distinct, setDistinct] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const status = row.saved
    ? 'Created'
    : row.skipped
      ? 'Skipped'
      : row.invalid
        ? 'Invalid row'
        : p
          ? labels[p.disposition]
          : 'Needs review';
  return (
    <article className="past-row" aria-label={f.title || 'Untitled race'}>
      <header>
        <h3>{f.title || 'Untitled race'}</h3>
        <strong>{status}</strong>
      </header>
      <p>
        {f.date || 'Date unknown'} · {f.type || 'Type missing'}
        {f.variant ? ' · ' + f.variant : ''} · {f.km ? f.km + ' km' : 'Distance unknown'} ·{' '}
        {f.ascent ? f.ascent + ' m ascent' : 'Ascent unknown'}
      </p>
      {row.saved ? (
        <Saved row={row} undo={undo} />
      ) : row.skipped ? (
        <Button variant="link" onClick={correct}>
          Restore and correct
        </Button>
      ) : (
        <>
          {row.sourceDate && <p>Source date · {row.sourceDate}</p>}
          {f.url && <p>Source · {f.url}</p>}
          {f.edition && <p>Edition · {f.edition}</p>}
          {row.invalid && <p role="alert">{row.invalid}</p>}
          {row.original && (
            <details>
              <summary>Original row</summary>
              <p>{row.original}</p>
            </details>
          )}
          {p?.reasons.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
          {p?.existing.map((e) => (
            <p key={e.id}>
              <a
                target="_blank"
                rel="noopener noreferrer"
                href={'/races?race=' + e.id + '&tab=overview'}
              >
                Reuse {e.title} · {e.date}
              </a>{' '}
              · {e.reason}
            </p>
          ))}
          {p?.recordings?.map((run) => (
            <label key={run.id} className="past-recording">
              <Checkbox
                checked={run.id === f.activityId}
                onCheckedChange={(v) => choose(v === true ? run.id : undefined)}
                aria-label={'Use ' + run.title + ' as evidence'}
              />
              <Source run={run} />
            </label>
          ))}
          {!!p?.recordings?.length && (
            <p className="form-footnote">
              Select a recording to use it as evidence only. Linking it takes a separate decision.
            </p>
          )}
          {p?.disposition === 'ambiguous' && p.contextDigest && (
            <label className="checkbox-row">
              <Checkbox checked={distinct} onCheckedChange={(v) => setDistinct(v === true)} />I
              checked the date and distance. This is a separate race.
            </label>
          )}
          {confirm && (
            <p role="status">
              <strong>Before</strong> · No race entry
              <br />
              <strong>After</strong> · {f.title} on {f.date}. Only the race and source details above
              will be saved. No workout, result, link, track or plan change.
            </p>
          )}
          <div className="past-links">
            {p?.contextDigest && (
              <Button
                disabled={!distinct && p.disposition === 'ambiguous'}
                onClick={confirm ? save : () => setConfirm(true)}
              >
                {confirm ? 'Confirm creation' : 'Review creation'}
              </Button>
            )}
            <Button variant="outline" onClick={correct}>
              Correct
            </Button>
            <Button variant="ghost" onClick={skip}>
              Skip
            </Button>
          </div>
        </>
      )}
    </article>
  );
}

export function PastRaceDialog({ start, today, close, changed }: Props) {
  const { request, refresh, data, envelope } = useWorkspace();
  const unavailable =
    !!start.correction &&
    !envelope.plugins.some((plugin) => plugin.id === 'agent-bridge' && plugin.enabled);
  const [rows, setRows] = useState<ImportRow[]>(() => [inputRow()]);
  const [mode, setMode] = useState<'manual' | 'paste' | 'preview' | 'loading'>(
    start.activity || start.correction ? 'loading' : 'manual',
  );
  const [editing, setEditing] = useState(0);
  const [raw, setRaw] = useState('');
  const [run, setRun] = useState<SourceActivity>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [attempt, retry] = useState(0);
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      if (start.activity) {
        const a = await request('race-analysis', 'past-race-activity', { id: start.activity });
        if (!active) return;
        setRun(a);
        setRows([inputRow({ date: a.localDate, title: a.title, activityId: a.id })]);
      } else if (start.correction) {
        const detail = await request('agent-bridge', 'details', { id: start.correction });
        const change = detail.changes.find((c) => c.entity === 'event');
        const e = change?.after,
          src = e?.pastRace;
        if (!e || !src || detail.status !== 'rejected')
          throw Error('Choose a rejected past race proposal to correct.');
        if (!active) return;
        setRows([
          {
            ...inputRow({
              date: e.date,
              title: e.title,
              type: e.raceType,
              url: src.sourceUrl ?? '',
              edition: src.editionId ?? '',
              variant: src.variant ?? '',
              activityId: src.activityId,
              km: src.distanceMeters ? String(src.distanceMeters / 1000) : '',
              ascent: src.ascentMeters != null ? String(src.ascentMeters) : '',
            }),
            draftRef: src.draftRef,
            sourceDate: src.sourceDate,
          },
        ]);
        setNotice(
          'The original proposal was rejected. Check your corrections before saving a separate owner edit.',
        );
      }
      if (active) setMode('manual');
    }
    if (!unavailable && (start.activity || start.correction))
      void load().catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [start, request, attempt, unavailable]);
  useEffect(() => {
    top.current?.focus();
  }, [mode, editing]);
  async function perform(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function replace(index: number, value: ImportRow) {
    return rows.map((r, i) => (i === index ? value : r));
  }
  async function preview(next: ImportRow[]) {
    const checked = next.map((r) => (r.skipped || r.saved ? r : validateInput(r)));
    const drafts = checked.flatMap((r) =>
      r.values && !r.skipped && !r.saved && !r.invalid ? [r.values] : [],
    );
    const result = drafts.length
      ? await request('race-analysis', 'past-races', { rows: drafts })
      : undefined;
    setRows(
      checked.map((r) => ({
        ...r,
        preview: result?.rows.find((p) => p.draftRef === r.draftRef),
        key: crypto.randomUUID(),
      })),
    );
    setMode('preview');
  }
  async function update(index: number, fields: Fields) {
    const current = rows[index]!;
    await preview(
      replace(index, {
        ...current,
        fields,
        invalid: undefined,
        skipped: false,
        preview: undefined,
        values: undefined,
      }),
    );
  }
  async function save(row: ImportRow, i: number) {
    const saved = await request('race-analysis', 'create-past-race', {
      values: row.values!,
      contextDigest: row.preview!.contextDigest!,
      idempotencyKey: row.key,
      ...(row.preview?.disposition === 'ambiguous' && { confirmedDistinct: true as const }),
    });
    const next = replace(i, { ...row, saved });
    setRows(next);
    setNotice('Race created. Your recording and training totals are unchanged.');
    changed();
    await refresh();
    if (next.some((r) => !r.saved && !r.skipped)) await preview(next);
  }
  const current = rows[editing]!;
  return (
    <Modal
      open
      onClose={() => {
        if (!busy) close();
      }}
      blockDismiss={busy}
      className="race-dialog past-import"
      title="Add past race"
      description="Create missing entries one at a time. Review recordings and results separately."
    >
      <div className="dialog-body">
        <h3 ref={top} tabIndex={-1}>
          {mode === 'preview'
            ? 'Review entries'
            : mode === 'paste'
              ? 'Paste results'
              : mode === 'loading'
                ? unavailable
                  ? 'Correction unavailable'
                  : 'Checking source…'
                : 'Race details'}
        </h3>
        <p className="form-footnote">
          Race dates and start times · {data.profile?.timezone ?? 'UTC'}
          {mode === 'preview' && ' · Race links open in a new tab to keep your list here.'}
        </p>
        {unavailable && mode === 'loading' && (
          <p role="alert">Enable Agent Workspace to open this correction.</p>
        )}
        {error && !unavailable && (
          <div role="alert">
            {error}{' '}
            <Button
              variant="link"
              onClick={() => {
                if (mode === 'loading') {
                  setError('');
                  retry((n) => n + 1);
                } else void perform(() => preview(mode === 'paste' ? pastedRows(raw) : rows));
              }}
            >
              Retry preview
            </Button>
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        <fieldset disabled={busy} aria-busy={busy}>
          {mode === 'manual' && (
            <>
              {run && (
                <p className="past-recording">
                  <Source run={run} />
                </p>
              )}
              {current.original && (
                <p className="form-footnote">Original row · {current.original}</p>
              )}
              <FieldsEditor
                row={current}
                today={today}
                edit={(value) =>
                  setRows(
                    replace(editing, {
                      ...value,
                      invalid: undefined,
                      values: undefined,
                      preview: undefined,
                      skipped: false,
                    }),
                  )
                }
              />
              {current.fields.activityId && (
                <Button
                  variant="link"
                  onClick={() => {
                    setRun(undefined);
                    setRows(
                      replace(editing, {
                        ...current,
                        fields: { ...current.fields, activityId: undefined },
                      }),
                    );
                  }}
                >
                  Remove recording evidence
                </Button>
              )}
              <p className="form-footnote">
                Enter the name, date and type. Preview to see local runs and hikes on that date, or
                start from an activity. Leave unknown values blank.
              </p>
            </>
          )}
          {mode === 'paste' && (
            <>
              <p>
                One race per line, separated by tabs or commas. Use YYYY-MM-DD. The first three
                fields are required. Leave optional cells empty.
              </p>
              <p>
                date, title, type (road or trail), km, ascent (m), URL, edition ID, variant, stage
                total (yes or no)
              </p>
              <label>
                Results table · up to 25 rows
                <textarea
                  rows={6}
                  value={raw}
                  onChange={(e) => setRaw(e.target.value)}
                  placeholder="2024-06-08,River trail,trail,21.1,900"
                />
              </label>
            </>
          )}
          {mode === 'preview' &&
            rows.map((r, i) => (
              <ReviewRow
                key={r.key}
                row={r}
                correct={() => {
                  setEditing(i);
                  setMode('manual');
                  setError('');
                  setNotice('');
                }}
                choose={(activityId) => void perform(() => update(i, { ...r.fields, activityId }))}
                skip={() =>
                  void perform(async () => {
                    // A skipped row may be the only cause of an ambiguity or repeat.
                    // Clear all confirmations even if the new preview fails.
                    const next = replace(i, { ...r, skipped: true }).map((row) => ({
                      ...row,
                      preview: undefined,
                      key: crypto.randomUUID(),
                    }));
                    setRows(next);
                    await preview(next);
                  })
                }
                undo={() =>
                  void perform(async () => {
                    await request('training', 'undo', {
                      id: r.saved!.changeId,
                      idempotencyKey: crypto.randomUUID(),
                    });
                    const next = replace(i, { ...r, saved: undefined, skipped: true });
                    setRows(next);
                    setNotice('Race creation undone. The source activity is unchanged.');
                    changed();
                    await refresh();
                    await preview(next);
                  })
                }
                save={() => void perform(() => save(r, i))}
              />
            ))}
        </fieldset>
      </div>
      <div className="dialog-actions">
        <Button variant="ghost" onClick={close} disabled={busy}>
          {mode === 'preview' ? 'Done' : 'Cancel'}
        </Button>
        {mode === 'manual' &&
          rows.length === 1 &&
          !start.activity &&
          !current.original &&
          !start.correction && (
            <Button variant="outline" disabled={busy} onClick={() => setMode('paste')}>
              Paste a list
            </Button>
          )}
        {mode === 'paste' && (
          <Button variant="ghost" disabled={busy} onClick={() => setMode('manual')}>
            Enter manually
          </Button>
        )}
        {(mode === 'manual' || mode === 'paste') && (
          <Button
            disabled={busy}
            onClick={() =>
              void perform(() =>
                mode === 'paste' ? preview(pastedRows(raw)) : update(editing, current.fields),
              )
            }
          >
            {busy ? 'Checking…' : 'Preview entries'}
          </Button>
        )}
      </div>
    </Modal>
  );
}
