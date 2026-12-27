'use client';
import { useState } from 'react';
import { Button, Field, Textarea } from '@athlete-panel/ui';
import {
  Check,
  Footprints,
  Wind,
  Sun,
  Utensils,
  Wrench,
  Mountain,
  Timer,
  LockKeyhole,
  ChevronDown,
} from 'lucide-react';
import {
  limiterLabels,
  type Limiter,
  type ReportedFields,
  type ReportedSource,
} from '@athlete-panel/contracts';
import { describeLimiters, factorOptions, sameReportedAnswer } from './reported-feedback';
import './limitation-fields.css';

const icons = {
  legs: Footprints,
  breathing: Wind,
  heat: Sun,
  fueling: Utensils,
  equipment: Wrench,
  surface: Mountain,
  pacing: Timer,
};

export function LimitationFields({
  sport,
  value,
  onChange,
  reference,
  reveal,
  busy,
}: {
  sport?: string | null;
  value: ReportedFields;
  onChange: (patch: ReportedFields) => void;
  reference?: ReportedSource;
  reveal: boolean;
  busy: boolean;
}) {
  const [more, setMore] = useState(false);
  const { limiters, limiterNote } = value;
  const selected = Array.isArray(limiters) ? limiters : [];
  const factors = [...new Set([...factorOptions(sport), ...selected])];
  function toggle(key: Limiter) {
    const next = selected.includes(key) ? selected.filter((v) => v !== key) : [...selected, key];
    onChange({ limiters: next.length ? next : null });
  }
  if (!more && !reveal && !limiters && !limiterNote && !reference)
    return (
      <Button
        type="button"
        className="more-limitations"
        variant="ghost"
        disabled={busy}
        onClick={() => setMore(true)}
        aria-expanded={false}
      >
        More feedback <ChevronDown size={16} aria-hidden />
      </Button>
    );
  return (
    <fieldset className="limitation-fields" aria-label="What limited you?" disabled={busy}>
      <div className="limitation-heading">
        <div>
          <strong>What limited you?</strong>
          <p>Optional · Select all that apply</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setMore(true);
            onChange({ limiters: null });
          }}
        >
          Skip
        </Button>
      </div>
      {reference && (
        <p className="limitation-reference">
          Linked {reference.source === 'workout' ? 'workout' : 'race review'} ·{' '}
          {describeLimiters(reference.limiters)} · {reference.date}
          {limiters && !sameReportedAnswer(limiters, reference.limiters)
            ? '. Your answer here stays separate.'
            : '. No need to answer twice.'}
        </p>
      )}
      <div className="limitation-options">
        {factors.map((key) => {
          const active = selected.includes(key),
            Icon = active ? Check : icons[key];
          return (
            <Button
              variant="outline"
              type="button"
              key={key}
              aria-pressed={active}
              onClick={() => toggle(key)}
            >
              <Icon size={15} aria-hidden />
              {limiterLabels[key]}
            </Button>
          );
        })}
      </div>
      <div className="limitation-options limitation-exclusive">
        {(['none', 'unknown'] as const).map((key) => (
          <Button
            variant="outline"
            type="button"
            key={key}
            aria-pressed={limiters === key}
            onClick={() => onChange({ limiters: limiters === key ? null : key })}
          >
            {limiters === key && <Check size={15} aria-hidden />}
            {describeLimiters(key)}
          </Button>
        ))}
      </div>
      <details>
        <summary>
          <LockKeyhole size={14} aria-hidden />
          {limiterNote ? 'Private note' : 'Add a private note'}
          <ChevronDown size={16} aria-hidden />
        </summary>
        <Field
          label="Private feedback note"
          hint="Shared only with assistants who can read this feedback and private notes."
        >
          <Textarea
            maxLength={300}
            rows={2}
            value={limiterNote ?? ''}
            onChange={(event) => onChange({ limiterNote: event.target.value || null })}
          />
        </Field>
      </details>
    </fieldset>
  );
}
