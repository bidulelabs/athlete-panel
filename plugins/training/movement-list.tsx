'use client';
import {
  useId,
  useRef,
  useState,
  useLayoutEffect,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { ChevronRight } from 'lucide-react';
import type { ExerciseSetsEdit, StrengthExercise } from '@athlete-panel/contracts';
import { NativeSelect } from '@athlete-panel/ui';
import { sessionLabel } from './strength-display';
import { performedSets } from './strength-comparison';
import { strengthLogRows, weightUsedText } from './strength-loads';
import { prescriptionEquipment, weightText } from './equipment';
import './movement-list.css';

type Rows = ReturnType<typeof strengthLogRows>;
export function dose(ex: StrengthExercise, imperial: boolean) {
  const target = [ex.sets, ex.repetitions].filter(Boolean).join(' × ');
  const items = ex.equipment
    ?.map((e) =>
      e.unitWeightKg != null && !e.customName
        ? (e.quantity ?? 1) + ' × ' + weightText(e.unitWeightKg, imperial)
        : prescriptionEquipment(e, imperial),
    )
    .join(', ');
  const load =
    items ||
    (ex.loadKind === 'bodyweight' || ex.weightKg === 0
      ? 'Bodyweight'
      : ex.weightKg != null
        ? weightText(ex.weightKg, imperial)
        : ex.loadDescription);
  return [target, load, ex.restSeconds != null && ex.restSeconds + ' s rest']
    .filter(Boolean)
    .join(' · ');
}

export function movementResults(rows: Rows, edits: ExerciseSetsEdit[]) {
  const byId = new Map(edits.map((e) => [e.exerciseId, e]));
  return rows.map((row) => {
    const edit = byId.get(row.id);
    return { ...row, current: edit ? edit.sets : row.sets, edited: !!edit };
  });
}

export function MovementList({
  rows,
  active,
  select,
  imperial,
  recorded,
  editing,
  note,
  overview,
  planned,
  children,
}: {
  rows: ReturnType<typeof movementResults>;
  active: number;
  select: (index: number) => void;
  imperial: boolean;
  recorded: boolean;
  editing?: boolean;
  note?: ReactNode;
  overview?: ReactNode;
  planned?: string;
  children: (index: number, selected: boolean) => ReactNode;
}) {
  const ref = useRef<HTMLOListElement>(null);
  const prefix = useId();
  const query = '(min-width:761px) and (max-width:1535px)';
  const [wide, setWide] = useState(
    () => typeof window !== 'undefined' && matchMedia(query).matches,
  );
  const [collapsed, setCollapsed] = useState(!wide);
  const interacted = useRef(false);
  useLayoutEffect(() => {
    const media = matchMedia(query);
    const sync = () => {
      setWide(media.matches);
      if (media.matches || !interacted.current) setCollapsed(!media.matches);
    };
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [query]);
  const stagedCount = rows.reduce((n, r) => n + (r.current?.reps.length ?? 0), 0);
  const prescribed = rows.filter((r) => r.exercise);
  const logged = prescribed.filter((r) => r.current?.reps.length).length;
  const count = stagedCount;
  function focus(i: number, tools = false) {
    interacted.current = true;
    setCollapsed(false);
    select(i);
    requestAnimationFrame(() => {
      const row = ref.current?.children.item(i);
      const button = row?.querySelector<HTMLButtonElement>('.movement-button');
      const tool = tools
        ? row?.querySelector<HTMLElement>(
            '.movement-detail :is(summary,button:enabled,input:enabled,a)',
          )
        : null;
      const target = tool || button;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({
        block: tools || wide ? 'nearest' : 'start',
      });
    });
  }
  return (
    <>
      {!wide && overview}
      {editing && !!prescribed.length && (
        <div className="record-progress" aria-live="polite">
          <strong>
            {logged} of {prescribed.length} exercises with sets
          </strong>
          <small>
            {count} {count === 1 ? 'set' : 'sets'} staged
            {planned != null ? ' · ' + planned + ' planned' : ''}
          </small>
        </div>
      )}
      <div className="movement-intro">
        <h3>Exercises</h3>
        {note}
        {rows.length > 12 && (
          <NativeSelect
            value=""
            aria-label="Jump to exercise"
            onChange={(event) => focus(Number(event.target.value))}
          >
            <option value="" disabled>
              Jump to…
            </option>
            {rows.map((r, i) => (
              <option key={r.id} value={i}>
                {i + 1} · {r.label}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
      <ol
        role="list"
        style={{ '--movements': Math.max(1, rows.length) } as CSSProperties}
        className="movement-list"
        ref={ref}
      >
        {rows.map(({ id, exercise, label, load, current, edited }, i) => {
          const selected = i === active && !collapsed;
          const result = current?.reps.length
            ? sessionLabel(
                {
                  measure: current.measure ?? 'reps',
                  perSide: !!current.perSide,
                  sets: performedSets(current, load),
                },
                imperial,
                true,
              )
            : load && !edited
              ? weightUsedText(load, imperial)
              : null;
          return (
            <li key={id}>
              <button
                className="movement-button"
                data-movement={id}
                type="button"
                aria-expanded={selected}
                aria-current={selected || (editing && active === i) ? true : undefined}
                aria-controls={prefix + '-' + i}
                onClick={(e) => {
                  if (
                    selected &&
                    getComputedStyle(e.currentTarget.parentElement!).display !== 'contents'
                  )
                    setCollapsed(true);
                  else focus(i, selected);
                }}
                onKeyDown={(e) => {
                  const to = (
                    {
                      ArrowUp: Math.max(i - 1, 0),
                      ArrowDown: Math.min(rows.length - 1, i + 1),
                      Home: 0,
                      End: rows.length - 1,
                      ArrowRight: i,
                      Enter: i,
                    } as Record<string, number>
                  )[e.key];
                  if (to === undefined) return;
                  e.preventDefault();
                  focus(to, e.key === 'Enter' || e.key === 'ArrowRight');
                }}
              >
                <span>{String(i + 1).padStart(2, '0')}</span>
                <span>
                  <strong>
                    {label}
                    {exercise?.variant ? ' · ' + exercise.variant : ''}
                  </strong>
                  <small>{exercise ? dose(exercise, imperial) : 'No longer prescribed'}</small>
                  {result && (
                    <small className="movement-result">
                      {edited ? 'Draft' : 'Logged'} ·{' '}
                      {result
                        .replace(' per side', ' / side')
                        .replace(/^(.* · )(1 × )([\d.]+ (?:kg|lb)) · \3 total$/, '$1$3 total')
                        .replace(/(\d+ × [\d.]+ (?:kg|lb)) · [\d.]+ (?:kg|lb) total$/, '$1')}
                    </small>
                  )}
                </span>
                <small>
                  {current?.reps.length
                    ? [current.reps.length, exercise?.sets].filter(Boolean).join(' / ')
                    : recorded
                      ? 'No sets'
                      : editing
                        ? '—'
                        : ''}
                </small>
                <ChevronRight size={15} aria-hidden="true" />
              </button>
              <div
                id={prefix + '-' + i}
                hidden={!selected}
                className="movement-detail"
                onKeyDown={(e) => {
                  if (
                    e.key === 'ArrowLeft' &&
                    e.target instanceof Element &&
                    !e.target.closest('input,textarea,select,[contenteditable]')
                  ) {
                    e.preventDefault();
                    focus(i);
                  }
                }}
              >
                {wide && selected && overview}
                {children(i, selected)}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
