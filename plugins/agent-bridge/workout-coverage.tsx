import { useState } from 'react';
import {
  Checkbox,
  Button,
  Input,
  Field,
  ErrorMessage,
  useWorkspace,
  dateLabel,
} from '@athlete-panel/ui';
import { dateSchema, type AgentDates } from '@athlete-panel/contracts';
import { addDays, effectiveDate } from '../training/public/shared';
import { describeAgentDates, type GrantScope } from '@athlete-panel/contracts';
import { CalendarDays, Clock, History } from 'lucide-react';
import type { ReactNode } from 'react';

const dates = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
export const workoutCoverage = (grant: GrantScope, today: string) =>
  describeAgentDates(grant, today, (day) => dates.format(new Date(day + 'T00:00:00Z')));

export function WorkoutCoverage({
  grant,
  today,
  expiry,
  active = true,
  invalid = false,
}: {
  grant: GrantScope;
  today: string;
  expiry: ReactNode;
  active?: boolean;
  invalid?: boolean;
}) {
  const coverage = invalid ? null : workoutCoverage(grant, today);
  return (
    <dl className="workout-coverage">
      <div>
        <dt>
          <History size={15} aria-hidden />
          Read history
        </dt>
        <dd>
          {coverage?.history ?? 'Check workout dates'}
          {coverage?.rolling && active && <small>Includes new records while connected.</small>}
        </dd>
      </div>
      <div>
        <dt>
          <CalendarDays size={15} aria-hidden />
          Workout proposals
        </dt>
        <dd>{coverage?.proposals ?? 'Check workout dates'}</dd>
      </div>
      <div>
        <dt>
          <Clock size={15} aria-hidden />
          Access expires
        </dt>
        <dd>
          {expiry}
          {active && <small>Apply changes before access ends.</small>}
        </dd>
      </div>
    </dl>
  );
}

export function useWorkoutDateDraft(today: string, saved?: AgentDates) {
  const initial = { from: saved?.from ?? today, to: saved?.to ?? addDays(today, 27) };
  const [limited, setLimited] = useState(!!(saved?.from || saved?.to));
  const [range, setRange] = useState(initial);
  const invalidRange =
    limited &&
    (!dateSchema.safeParse(range.from).success ||
      !dateSchema.safeParse(range.to).success ||
      range.to < range.from);

  function reset() {
    setLimited(!!(saved?.from || saved?.to));
    setRange(initial);
  }
  const dates: AgentDates = limited ? range : { from: null, to: null };
  return { limited, setLimited, range, setRange, reset, invalidRange, dates };
}

export function WorkoutDateFields({ draft }: { draft: ReturnType<typeof useWorkoutDateDraft> }) {
  const { data } = useWorkspace();
  const { limited, setLimited, range, setRange, invalidRange } = draft;
  const excluded =
    limited && !invalidRange
      ? data.workouts
          .flatMap((w) => {
            const day = w.completion?.performedDate ?? effectiveDate(w, data.plans);
            return day && day < range.from ? [day] : [];
          })
          .sort()
          .at(-1)
      : undefined;

  return (
    <div className="connection-scope">
      <label className="checkbox-row">
        <Checkbox checked={limited} onCheckedChange={(v) => setLimited(v === true)} />
        Limit workout dates
      </label>
      {limited && (
        <>
          <div className="form-grid">
            <Field label="Workouts from">
              <Input
                required
                type="date"
                value={range.from}
                onChange={(event) => setRange({ ...range, from: event.target.value })}
              />
            </Field>
            <Field label="Workouts through">
              <Input
                required
                type="date"
                min={range.from}
                value={range.to}
                onChange={(event) => setRange({ ...range, to: event.target.value })}
              />
            </Field>
          </div>
          {invalidRange ? (
            <ErrorMessage error="Choose both dates, with the last day on or after the first." />
          ) : (
            <p className="form-footnote">
              Both days are included. Outside these dates your assistant cannot read training
              history or propose workout changes.
            </p>
          )}
          {excluded && (
            <div role="status">
              <p className="form-footnote">
                The workout on {dateLabel(excluded)} is before the first shared day.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRange({ ...range, from: excluded })}
              >
                Include {dateLabel(excluded)}
              </Button>
            </div>
          )}
        </>
      )}
      <p className="form-footnote">
        Choosing a race does not change workout dates. Race and injury permissions keep their own
        limits.
      </p>
    </div>
  );
}
