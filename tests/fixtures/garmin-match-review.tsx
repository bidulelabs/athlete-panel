import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Checkbox, Modal, UiProvider, duration } from '@athlete-panel/ui';
import { GarminMatchReview } from '../../plugins/training/garmin-match-review';
import {
  garminMatchTime,
  reviewGarminMatches,
  type GarminMatchChoice,
} from '../../plugins/training/garmin-matches';
import { weeklySummary } from '../../plugins/training/summary';
import { garminMatchFixture, matchWeek, running } from './garmin-matches';

const { state, evidence, target, easy, steady, jog } = garminMatchFixture();
const scenario = new URLSearchParams(location.search).get('case');
const workout = scenario === 'single' ? easy : scenario === 'conflict' ? jog : steady;
if (scenario === 'empty')
  evidence.activities = state.activities = state.activities.filter(
    (a) => a.localDate !== '2026-10-08',
  );
const week = weeklySummary(state, matchWeek);

// The fixture supplies the future host inputs. It never submits a command.
function Harness() {
  const [open, setOpen] = useState(true);
  const [correct, setCorrect] = useState(false);
  const [choice, choose] = useState<GarminMatchChoice | null>(null);
  const request = { ...target(workout), finalSport: correct ? running : undefined };
  const { rows } = reviewGarminMatches(evidence, [request], choice ? [choice] : []);
  const time = garminMatchTime(week, rows);
  const correction = workout === steady && scenario !== 'empty' && (
    <label className="checkbox-row">
      <Checkbox
        checked={correct}
        onCheckedChange={(v) => {
          setCorrect(v === true);
          choose(null);
        }}
      />
      Change workout sport to Running
    </label>
  );
  return (
    <>
      {!open && <Button onClick={() => setOpen(true)}>Review Garmin match</Button>}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        wide
        title="Review Garmin match"
        focusHeading
      >
        <div className="dialog-body">
          <GarminMatchReview
            row={rows[0]!}
            units="metric"
            timeZone="Europe/Paris"
            onChoice={(value) => {
              choose(value);
              if (value?.kind === 'skip') setCorrect(false);
            }}
            sportControl={correction}
          />
          <div className="dialog-actions">
            <output style={{ display: 'flex', flexWrap: 'wrap', columnGap: 16 }}>
              <span>5–11 Oct · Planned {duration(time.planned.value)}</span>
              <span>
                Actual {duration(time.before.value)} → {duration(time.after.value)}
              </span>
            </output>
          </div>
        </div>
      </Modal>
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <UiProvider>
    <Harness />
  </UiProvider>,
);
