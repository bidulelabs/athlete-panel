import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { planSchema, workoutSchema, type ProposalDetails } from '@athlete-panel/contracts';
import { ProposedEdits } from '../../plugins/agent-bridge/proposal-changes';
import { noProposalNames } from '../../plugins/agent-bridge/proposal-weeks';
import { addDays } from '../../plugins/training/dates';
import { sessionVolume } from '../../plugins/training/summary';
import type { PlannedWeekLoad } from '../../plugins/agent-bridge/proposal-week-load';

vi.mock('@athlete-panel/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@athlete-panel/ui')>()),
  useWorkspace: () => ({ data: { profile: { units: 'metric' } }, weekStartsOn: 1 }),
}));

function changes(
  count: number,
  entity: 'workout' | 'plan' = 'workout',
): ProposalDetails['changes'] {
  return Array.from({ length: count }, (_, index) => {
    const record = {
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      revision: 1,
      title: `Synthetic result ${index}`,
    };
    const base = { id: record.id, before: null };
    const date = addDays('2027-01-01', index % 365);
    return entity === 'plan'
      ? { ...base, entity: 'plan', after: planSchema.parse(record) }
      : {
          ...base,
          entity: 'workout',
          afterEffectiveDate: date,
          after: workoutSchema.parse({
            ...record,
            sport: 'running',
            schedule: { kind: 'independent', date },
          }),
        };
  });
}

const render = (
  records: ProposalDetails['changes'],
  filtered: boolean,
  plannedLoad: PlannedWeekLoad | null = null,
) =>
  renderToStaticMarkup(
    createElement(ProposedEdits, {
      changes: records,
      namesById: noProposalNames,
      plannedLoad,
      filtered,
      collapsed: !filtered,
    }),
  );

describe('proposal review rendering budget', () => {
  it('opens up to 200 filtered matches across months', () => {
    const html = render(changes(200), true);
    expect(html.match(/class="proposal-diff"/g)).toHaveLength(200);
    expect(html).toContain('Synthetic result 199');
  });

  it.each([201, 1500])('defers rows for %i broad filter matches', (count) => {
    const html = render(changes(count), true);
    expect(html).toContain('proposal-month');
    expect(html).not.toContain('class="proposal-diff"');
    expect(html).not.toContain('Synthetic result');
  });

  it('keeps the annual proposal collapsed without filters', () => {
    expect(render(changes(1500), false)).not.toContain('Synthetic result');
  });

  it('also defers a broad result containing undated plans', () => {
    const html = render(changes(201, 'plan'), true);
    expect(html).toContain('201 plans');
    expect(html).not.toContain('Synthetic result');
  });

  const plannedLoadOf = (datesLeft: string[] = []) => {
    const loadOf = vi.fn(() => ({
      now: sessionVolume([]),
      afterProposal: sessionVolume([
        { sport: 'running', durationSeconds: 3600, distanceMeters: 10000 },
      ]),
    }));
    return { loadOf, plannedLoad: { loadOf, datesLeftBy: () => datesLeft } };
  };

  it('computes the planned load of the open weeks only, and of none for a closed proposal', () => {
    const { loadOf, plannedLoad } = plannedLoadOf();
    expect(render(changes(1500), true, plannedLoad)).not.toContain('Planned load');
    expect(loadOf).not.toHaveBeenCalled();
    expect(render(changes(50), false, plannedLoad)).not.toContain('Planned load');
    expect(loadOf).not.toHaveBeenCalled();
    const html = render(changes(10), true, plannedLoad);
    expect(loadOf.mock.calls).toEqual([['2026-12-28'], ['2027-01-04']]);
    expect(html.match(/Planned load, now to after proposal/g)).toHaveLength(2);
    expect(render(changes(10), true)).not.toContain('Planned load');
  });

  it('adds a week a workout moves out of, with its load and no edit row', () => {
    const { loadOf, plannedLoad } = plannedLoadOf(['2026-11-05']);
    const html = render(changes(10), true, plannedLoad);
    expect(loadOf.mock.calls).toEqual([['2026-11-02'], ['2026-12-28'], ['2027-01-04']]);
    expect(html).toContain('Week of 2 Nov 2026');
    expect(html).toContain('1 workout moved out');
    expect(html.match(/class="proposal-diff"/g)).toHaveLength(10);
  });

  it('keeps a month a workout moves out of, in a proposal with many months', () => {
    const { plannedLoad } = plannedLoadOf(['2026-05-05']);
    const html = render(changes(201), true, plannedLoad);
    expect(html).toContain('May 2026');
    expect(html).toContain('1 workout moved out');
  });
});
