import type { ReactNode } from 'react';
import { CircleCheck, CircleMinus, CirclePause } from 'lucide-react';
import { dateTimeLabel } from './primitives';

export function ImportConnection({
  connected,
  paused,
  children,
}: {
  connected: boolean;
  paused?: boolean;
  children: ReactNode;
}) {
  const Icon = paused ? CirclePause : connected ? CircleCheck : CircleMinus;
  return (
    <span className="import-connection" data-active={connected && !paused}>
      <Icon aria-hidden="true" size={16} />
      {children}
    </span>
  );
}

export function ImportTime({ value, zone }: { value?: string | null; zone?: string }) {
  return value ? <time dateTime={value}>{dateTimeLabel(value, zone)}</time> : <>No sync yet</>;
}

export function ImportSummary({ label, children }: { label: string; children: ReactNode }) {
  return (
    <dl className="import-summary" aria-label={label}>
      {children}
    </dl>
  );
}
