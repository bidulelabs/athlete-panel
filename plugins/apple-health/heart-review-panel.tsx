'use client';

import type { AppleHeartReview } from '@athlete-panel/contracts';
import {
  Button,
  dateTimeLabel,
  ErrorMessage,
  Field,
  NativeSelect,
  useAction,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { useEffect, useState, type ReactNode } from 'react';

const reasons = {
  multiple:
    'More than one sensor recorded enough readings to compete. Check which devices recorded the workout.',
  overlap:
    'Another workout overlaps this one or the workout needs correction. Check the original recording.',
  quality:
    'The timing, coverage or heart rate doesn’t match reliably. Wait for the upload to finish and check again.',
};

type Props = {
  activityId: string;
  request: PluginPageProps['request'];
  zone?: string;
  onChange?: () => void;
};

export function HeartReviewPanel({ activityId, request, zone, onChange }: Props) {
  const [review, setReview] = useState<AppleHeartReview | 'failed'>();
  const [refresh, setRefresh] = useState(0);

  const [selected, setSelected] = useState('');
  const action = useAction();
  useEffect(() => {
    let current = true;
    void request('apple-health', 'heart-review', { activityId }).then(
      (result) => {
        if (current) setReview(result);
      },
      () => {
        if (current) setReview('failed');
      },
    );
    return () => {
      current = false;
    };
  }, [activityId, request, refresh]);
  if (!review) return null;
  const retry = (
    <Button
      variant="link"
      size="sm"
      disabled={action.busy}
      onClick={() => {
        action.setError(null);
        setSelected('');
        setReview(undefined);
        setRefresh((n) => n + 1);
        onChange?.();
      }}
    >
      Check again
    </Button>
  );
  if (review === 'failed' || review.status === 'unavailable')
    return (
      <div className="apple-heart-review">
        <p>
          {review === 'failed'
            ? 'Heart-rate readings couldn’t load.'
            : 'No individual heart-rate readings are attached. Check Heart access in Sync for Health.'}
        </p>
        {retry}
      </div>
    );
  if (review.status === 'attached') return null;
  const expiry = review.expiresAt && (
    <p>
      Readings start expiring{' '}
      <time dateTime={review.expiresAt}>{dateTimeLabel(review.expiresAt, zone)}</time>.
    </p>
  );
  if (review.status === 'blocked')
    return (
      <div className="apple-heart-review">
        <h3>Heart rate unavailable</h3>
        <p>{reasons[review.reason]}</p>
        {expiry}
        {retry}
      </div>
    );
  const choice =
    review.status === 'ambiguous'
      ? review.choices.find((option) => option.stamp === selected)
      : review;
  return (
    <>
      {review.status === 'ambiguous' && (
        <SensorPicker review={review} selected={choice?.stamp ?? ''} onChange={setSelected}>
          {!choice && expiry}
          {!choice && retry}
        </SensorPicker>
      )}
      {choice && (
        <ReviewChoice
          key={choice.stamp}
          review={choice}
          expiry={expiry}
          action={action}
          retry={retry}
          decide={() =>
            action.run(async () => {
              const result = await request('apple-health', 'decide-heart-review', {
                activityId,
                stamp: choice.stamp,
                decision: choice.status === 'pending' ? 'use' : 'withdraw',
              });
              setReview(result);
              onChange?.();
            })
          }
        />
      )}
    </>
  );
}

function SensorPicker({
  review,
  selected,
  onChange,
  children,
}: {
  review: Extract<AppleHeartReview, { status: 'ambiguous' }>;
  selected: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="apple-heart-review">
      <h3>Which sensor did you use?</h3>
      <p>Several sensors match this workout. Choose one to keep its readings separate.</p>
      <Field label="Heart-rate sensor">
        <NativeSelect value={selected} onChange={(event) => onChange(event.target.value)}>
          <option value="">Choose a sensor</option>
          {review.choices.map((option) => (
            <option key={option.stamp} value={option.stamp}>
              {option.writer} · {option.count.toLocaleString()} readings
            </option>
          ))}
        </NativeSelect>
      </Field>
      {children}
    </div>
  );
}

const titles = {
  automatic: 'Heart rate matched automatically',
  reviewed: 'Heart rate attached',
  pending: 'Confirm your heart-rate sensor',
};

function ReviewChoice({
  review,
  expiry,
  action,
  retry,
  decide,
}: {
  review: Extract<AppleHeartReview, { stamp: string }>;
  expiry: ReactNode;
  action: ReturnType<typeof useAction>;
  retry: ReactNode;
  decide: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  const attached = review.status !== 'pending';
  return (
    <section className="apple-heart-review" aria-label="Heart-rate source">
      <h3>{titles[review.status]}</h3>
      <p>
        <strong>
          <bdi>{review.writer}</bdi>
        </strong>{' '}
        · {review.count.toLocaleString()} readings · {(review.coverage * 100).toFixed(2)}%{' '}
        {review.perSecond ? 'of seconds observed' : 'time covered'}
      </p>
      {review.perSecond && (
        <p>
          Readings within each second are averaged for analysis. The original readings are kept.
        </p>
      )}
      {review.otherSources.map(({ writer, count }) => (
        <p key={writer}>
          <bdi>{writer}</bdi> · {count} {count === 1 ? 'reading' : 'readings'} left out
        </p>
      ))}
      {expiry}
      {!attached && (
        <p>
          The average matches this workout. A generic name can cover several devices. Confirm only
          if these readings came from one sensor you used for this workout. Agents with access to
          this workout and heart rate can then read these samples.
        </p>
      )}
      {attached && confirm && (
        <p>
          Remove this link? The readings may expire immediately if they arrived more than 48 hours
          ago.
        </p>
      )}
      <ErrorMessage error={action.error} />
      <div className="apple-sync-actions">
        {action.error ? (
          retry
        ) : attached && !confirm ? (
          <Button size="sm" variant="outline" onClick={() => setConfirm(true)}>
            Remove link
          </Button>
        ) : (
          <Button
            size="sm"
            variant={attached ? 'danger' : 'default'}
            disabled={action.busy}
            onClick={decide}
          >
            {action.busy ? 'Saving…' : attached ? 'Remove from workout' : 'Use for this workout'}
          </Button>
        )}
        {confirm && (
          <Button
            size="sm"
            variant="outline"
            disabled={action.busy}
            onClick={() => setConfirm(false)}
          >
            Cancel
          </Button>
        )}
        {!action.error && !attached && retry}
      </div>
    </section>
  );
}
