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
    <div className="year-recap-entry">
      <HistorySheet
        title={`Your ${period.year}`}
        description={`From 1 January to ${dateLabel(period.lastDay, { day: 'numeric', month: 'long' })}`}
        className="year-recap-sheet"
        onOpen={() => undefined}
        trigger={
          <Button variant="outline">
            <Trophy size={16} aria-hidden="true" />
            Your {period.year}
          </Button>
        }
      >
        <YearRecapBody {...period} />
      </HistorySheet>
    </div>
  );
}
