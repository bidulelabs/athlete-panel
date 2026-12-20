'use client';

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Download, Flag, Printer } from 'lucide-react';
import { Button, EmptyState, PageHeader, dateLabel, type PluginPageProps } from '@athlete-panel/ui';
import type { RaceAnalysis } from '@athlete-panel/contracts';
import { carryPlan } from './carry';
import { CourseProfileFigure } from './course-profile-figure';
import { NeedsReviewNotice } from './needs-review-notice';
import { raceCardContent, raceCardHasContent, type RaceCardStop } from './race-card';
import { raceCardFile, raceCardFileName } from './race-card-file';
import { stationArrivals } from './race-day';
import { strategyNeedsReview } from './race-plan-form';

const longDate = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const;

function downloadHtml(filename: string, html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function Briefing({ text }: { text: string }) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const element = paragraph.current!;
    const measure = () => {
      if (!open) setOverflowing(element.scrollHeight > element.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, open]);
  return (
    <>
      <p ref={paragraph} className={open ? 'race-card-brief' : 'race-card-brief clamped'}>
        {text}
      </p>
      {(overflowing || open) && (
        <button
          type="button"
          className="race-card-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Less' : 'More'}
        </button>
      )}
    </>
  );
}

function StopNode({ stop }: { stop: RaceCardStop }) {
  const edge = stop.marker === 'S' || stop.marker === 'F';
  return (
    <li className="race-card-node">
      <span className={edge ? 'race-card-marker solid' : 'race-card-marker'} aria-hidden="true">
        {stop.marker}
      </span>
      <div>
        <div className="race-card-stop-head">
          <h3>
            {stop.name}
            {stop.distanceLabel && <span className="race-card-km">{stop.distanceLabel}</span>}
          </h3>
          {stop.time && <span className="race-card-time">{stop.time}</span>}
        </div>
        {(stop.action || stop.notices.length > 0) && (
          <p className="race-card-action">
            {stop.action}
            {stop.notices.map((notice) => (
              <span key={notice} className="race-card-badge">
                {notice}
              </span>
            ))}
          </p>
        )}
        {stop.carried.length > 0 && (
          <div className="race-card-carry">
            <span className="race-card-carry-label">Leave with</span>
            <ul className="race-card-chips" role="list">
              {stop.carried.map(({ amount, name }, index) => (
                <li
                  key={`${name}-${index}`}
                  className={stop.overCapacity && name === 'water' ? 'over' : undefined}
                >
                  <b>{amount}</b> {name}
                  {stop.overCapacity && name === 'water' && ', over capacity'}
                </li>
              ))}
            </ul>
          </div>
        )}
        {stop.cutoff && (
          <p className={stop.cutoffMissed ? 'race-card-cutoff late' : 'race-card-cutoff'}>
            Cutoff <b>{stop.cutoff.time}</b>
            {stop.cutoff.margin && (
              <>
                {' · '}
                <b>{stop.cutoff.margin}</b>
              </>
            )}
          </p>
        )}
      </div>
    </li>
  );
}

const RailLeg = ({ text }: { text: string | null }) => (
  <li className="race-card-leg" aria-hidden={text ? undefined : true}>
    <span>{text}</span>
  </li>
);

const RailNote = ({ title, text }: { title: string; text: string }) => (
  <li className="race-card-node">
    <span className="race-card-marker dot" aria-hidden="true" />
    <p className="race-card-note">
      <b>{title}</b>
      {text}
    </p>
  </li>
);

export function RaceCard({
  preparationDirty,
  race,
  course,
  sections,
  estimate,
  data,
  request,
  onOpenTab,
}: Pick<PluginPageProps, 'data' | 'request'> &
  Pick<RaceAnalysis, 'race' | 'course' | 'sections' | 'estimate'> & {
    onOpenTab: (tab: 'race-day' | 'nutrition') => void;
    preparationDirty: boolean;
  }) {
  const racePlan = data.racePlans.find((candidate) => candidate.eventId === race.id);
  const units = data.profile?.units ?? 'metric';
  const dateText = dateLabel(race.date, longDate);
  const header = (actions?: ReactNode) => (
    <PageHeader
      eyebrow="Race / Race card"
      title={race.title}
      description={dateText}
      actions={actions}
    />
  );
  if (!racePlan || !raceCardHasContent(racePlan))
    return (
      <div className="race-analysis race-card">
        {header()}
        <EmptyState
          icon={<Flag size={25} />}
          title="No race card yet"
          action={
            <div className="race-empty-actions">
              <Button onClick={() => onOpenTab('race-day')}>Open Race day</Button>
              <Button variant="outline" onClick={() => onOpenTab('nutrition')}>
                Open Nutrition
              </Button>
            </div>
          }
        >
          The card is built from the aid stations and gear on Race day and the food plan on
          Nutrition. Add any of them to see it here.
        </EmptyState>
      </div>
    );
  const raceDay = stationArrivals(estimate, sections, racePlan);
  const products = data.profile?.nutrition?.products ?? [];
  const card = raceCardContent({
    racePlan,
    course,
    raceDay,
    carry: carryPlan(
      raceDay,
      racePlan.nutrition,
      products,
      data.profile?.nutrition?.carryCapacityMillilitres ?? null,
    ),
    products,
    units,
  });
  const needsReview = strategyNeedsReview(racePlan, course?.id ?? null);
  const download = () =>
    downloadHtml(
      raceCardFileName(race.title),
      raceCardFile({
        card,
        title: race.title,
        dateText,
        downloadedOn: new Date().toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' }),
        needsReview,
      }),
    );
  return (
    <div className="race-analysis race-card">
      {header(
        <>
          <Button variant="ghost" onClick={() => onOpenTab('race-day')}>
            <ArrowLeft size={15} />
            Back to Race day
          </Button>
          <Button variant="outline" onClick={download}>
            <Download size={15} />
            Download offline copy
          </Button>
          <Button variant="outline" onClick={() => window.print()}>
            <Printer size={15} />
            Print
          </Button>
        </>,
      )}
      <NeedsReviewNotice
        racePlan={racePlan}
        courseId={course?.id ?? null}
        request={request}
        hasUnsavedChanges={preparationDirty}
      >
        The course or your target changed after this plan was written. Check that the card still
        holds.
      </NeedsReviewNotice>
      <article className="race-card-sheet" aria-label="Race card">
        <div className="race-card-print-title">
          <h1>{race.title}</h1>
          <p>{dateText}</p>
        </div>
        {needsReview && (
          <p className="race-card-review-line">
            This plan needs review: the course or the target changed after it was written.
          </p>
        )}
        <header>
          <div className="race-card-label">Expected finish</div>
          {card.expectedFinish ? (
            <strong className="race-card-finish">{card.expectedFinish}</strong>
          ) : (
            <strong className="race-card-finish missing">Not estimated yet</strong>
          )}
          {card.expectedFinish && (
            <p className="race-card-sub">
              {card.startTime ? (
                <>
                  Start <b>{card.startTime}</b>
                </>
              ) : (
                'After the start'
              )}
              {card.finishLikely && (
                <>
                  {' · likely between '}
                  <b>{card.finishLikely.low}</b>
                  {' and '}
                  <b>{card.finishLikely.high}</b>
                </>
              )}
            </p>
          )}
          {card.warning && (
            <p className="race-card-warning" role="status">
              {card.warning}
            </p>
          )}
          {card.assumption && (
            <p className="race-card-assumption">
              {card.assumption.chips.map((chip) => (
                <span key={chip} className="race-card-chip">
                  {chip}
                </span>
              ))}
              <span>{card.assumption.note}</span>
            </p>
          )}
          {card.profile && <CourseProfileFigure profile={card.profile} />}
        </header>
        {card.briefing && (
          <section className="race-card-section">
            <h2 className="race-card-heading">Keep in mind</h2>
            <Briefing text={card.briefing} />
          </section>
        )}
        <section className="race-card-section">
          <h2 className="sr-only">Route</h2>
          <ol className="race-card-route">
            {card.breakfast && (
              <>
                <RailNote title="Breakfast" text={card.breakfast} />
                <RailLeg text={null} />
              </>
            )}
            {card.stops.map((stop, index) => (
              <Fragment key={stop.marker}>
                {index > 0 && <RailLeg text={card.stops[index - 1]!.nextLeg} />}
                <StopNode stop={stop} />
              </Fragment>
            ))}
            {card.recovery && (
              <>
                <RailLeg text={null} />
                <RailNote title="Recovery" text={card.recovery} />
              </>
            )}
          </ol>
        </section>
        {card.cues.length > 0 && (
          <section className="race-card-section">
            <h2 className="race-card-heading">During the race</h2>
            <ul className="race-card-cues">
              {card.cues.map((cue, index) => (
                <li key={`${cue.when}-${index}`}>
                  <b>{cue.when}</b>
                  <span>{cue.text}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {(card.foodRates.length > 0 || card.foodSchedule.length > 0) && (
          <section className="race-card-section">
            <h2 className="race-card-heading">Food, per hour</h2>
            {card.foodRates.length > 0 && (
              <dl className="race-card-rates">
                {card.foodRates.map(({ label, value }) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {card.foodSchedule.length > 0 && (
              <ul className="race-card-schedule">
                {card.foodSchedule.map(({ name, rate }, index) => (
                  <li key={`${name}-${index}`}>
                    <span>{name}</span>
                    <span>{rate}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {card.gear.length > 0 && (
          <section className="race-card-section">
            <h2 className="race-card-heading">Gear</h2>
            <ul className="race-card-gear">
              {card.gear.map((item) => (
                <li key={item.id}>
                  <span className="race-card-box" aria-hidden="true">
                    {item.packed ? '✓' : ''}
                  </span>
                  <span>
                    <span className="sr-only">{item.packed ? 'Packed: ' : 'Not packed: '}</span>
                    {item.name}
                    {item.mandatory && <b> · Mandatory</b>}
                  </span>
                  {item.where && <small>{item.where}</small>}
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="race-card-foot">
          {card.writtenFor} · plan revision {card.revision}
        </p>
      </article>
    </div>
  );
}
