'use client';

import { Trophy } from 'lucide-react';
import { Button, dateLabel, HistorySheet, localDate, useWorkspace } from '@athlete-panel/ui';
import { YearRecapBody } from './year-recap-body';
import { yearRecapPeriod } from './year-recap-figures';
import './year-recap.css';

export function YearRecapEntry() {
  const { data } = useWorkspace();
  const period = yearRecapPeriod(localDate(new Date(), data.profile?.timezone));
  if (!period) return null;
  return (
    <HistorySheet
      title={`Your ${period.year}`}
      description={`From 1 January to ${dateLabel(period.lastDay, { day: 'numeric', month: 'long' })}`}
      className="year-recap-sheet"
      onOpen={() => undefined}
      trigger={
        <Button variant="outline" className="calendar-toolbar-action">
          <Trophy size={16} aria-hidden="true" />
          <span>Your {period.year}</span>
        </Button>
      }
    >
      <YearRecapBody {...period} />
    </HistorySheet>
  );
}
