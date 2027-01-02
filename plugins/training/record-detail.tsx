'use client';
import { isValidElement, useState, type ReactElement, type ReactNode } from 'react';
import { Check, ChevronRight, Ellipsis, X, type LucideIcon } from 'lucide-react';
import { Button, dateLabel, Modal, SportIcon } from '@athlete-panel/ui';
import './record-detail.css';

export function DetailPage({
  title,
  subtitle,
  close,
  children,
  actions,
  className = '',
}: {
  title: string;
  subtitle?: string;
  close: () => void;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <Modal
      open
      onClose={close}
      title={title}
      description={subtitle}
      className={'record-page ' + className}
      back={close}
      focusHeading
    >
      <div className="dialog-body">{children}</div>
      <div className="dialog-actions">
        {actions ?? (
          <Button variant="outline" type="button" onClick={close}>
            Done
          </Button>
        )}
      </div>
    </Modal>
  );
}

export function RecordHeader({
  sport,
  label,
  date,
  status,
  close,
  closeLabel,
  children,
}: {
  sport: string | null;
  label: string;
  date: string | null;
  status: string;
  close: () => void;
  closeLabel: string;
  children?: ReactNode;
}) {
  const [more, setMore] = useState(false);
  const when = date
    ? dateLabel(date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    : 'Undated plan';
  return (
    <>
      <div className="record-head">
        <div className="record-id">
          <SportIcon sport={sport} size={18} />
          <strong>{label.split(' · ').at(-1)}</strong>
          <span>{when}</span>
        </div>
        <span className="record-state" data-state={status}>
          {['Completed', 'Linked'].includes(status) && <Check size={14} aria-hidden />}
          {status}
        </span>
        {children && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="More actions"
            title="More actions"
            onClick={() => setMore(true)}
          >
            <Ellipsis size={20} />
          </Button>
        )}
        <Button type="button" variant="ghost" size="icon" aria-label={closeLabel} onClick={close}>
          <X size={19} />
        </Button>
      </div>
      {more && (
        <DetailPage
          title="More actions"
          subtitle={when + ' · ' + label.split(' · ').at(-1)}
          close={() => setMore(false)}
          className="more-actions"
        >
          {children}
        </DetailPage>
      )}
    </>
  );
}

export function DetailRow({
  icon: Icon,
  label,
  detail,
  onClick,
  disabled,
  name,
}: {
  icon: LucideIcon | ReactElement;
  label: string;
  detail?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  name?: string;
}) {
  return (
    <button
      type="button"
      className="detail-row"
      disabled={disabled}
      aria-label={name}
      onClick={onClick}
    >
      {isValidElement(Icon) ? Icon : <Icon size={17} aria-hidden />}
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <ChevronRight size={15} aria-hidden />
    </button>
  );
}

export function RecordNumbers({
  items,
}: {
  items: ([string, string] | false | null | undefined)[];
}) {
  const values = items.filter((x): x is [string, string] => !!x);
  if (!values.length) return null;
  return (
    <dl className="record-numbers">
      {values.map(([label, val]) => {
        const [, number, unit] = /^([\d.,:]+)\s+(.+)$/.exec(val) ?? [];
        return (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {number ?? val}
              {unit && <small> {unit}</small>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function recordTime(seconds: number) {
  const whole = Math.round(seconds);
  return whole % 60 === 0
    ? whole / 60 + ' min'
    : Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}
