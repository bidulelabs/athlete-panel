import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  planSchema,
  proposalDetailsSchema,
  proposalReviewSchema,
  workoutSchema,
  type PlannedLoad,
  type ProposalDetails,
} from '@athlete-panel/contracts';
import {
  isOrdinaryProposal,
  proposalReviewItems,
} from '../../plugins/agent-bridge/proposal-approval';
import { ProposedEdits } from '../../plugins/agent-bridge/proposal-changes';
import { quickScanWeek } from '../../plugins/agent-bridge/proposal-browser';
import { durationDelta } from '../../plugins/agent-bridge/proposal-week-load';
import { workoutIcon, workoutScan } from '../../plugins/agent-bridge/proposal-workout';
import {
  chartPeakSeconds,
  weekTimeChange,
} from '../../plugins/agent-bridge/proposal-week-load-view';
import { noProposalNames } from '../../plugins/agent-bridge/proposal-weeks';
import { addDays } from '../../plugins/training/dates';
import { sessionVolume } from '../../plugins/training/summary';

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
  plannedLoad: PlannedLoad | null = null,
) =>
  renderToStaticMarkup(
    createElement(ProposedEdits, {
      changes: proposalReviewItems(records),
      namesById: noProposalNames,
      plannedLoad,
      filtered,
      collapsed: !filtered && records.length > 20,
    }),
  );

describe('whole proposal review', () => {
  it('keeps a small distance change visible alongside a time change and additional fields', () => {
    const change = changes(1)[0]!;
    if (change.entity !== 'workout' || !change.after) throw new Error('Expected a workout');
    const before = { ...change.after, distanceMeters: 5000, durationSeconds: 1800 };
    const after = { ...before, distanceMeters: 5025, durationSeconds: 1810 };
    const scan = workoutScan(before, after, 'metric', [
      { field: 'Duration', before: '30 min', after: '30 min 10 s' },
      { field: 'Distance', before: '5 km', after: '5.025 km' },
      { field: 'Title', before: 'Easy', after: 'Steady' },
    ]);
    const preview = renderToStaticMarkup(scan?.preview);
    expect(preview).toMatch(/30 min.*30 min 10 s.*5 km.*5\.025 km/);
    expect(preview).toContain('+1');
    expect(preview).toContain('more field');
  });

  it('keeps missing exercise loads separate from bodyweight and converts a pair of weights per item', () => {
    const change = changes(1)[0]!;
    if (change.entity !== 'workout' || !change.after) throw new Error('Expected a workout');
    const strength = {
      ...change.after,
      sport: 'fitness_equipment',
      sportSubgroup: 'strength_training',
      exercises: [
        {
          name: 'Carry',
          equipment: [{ equipmentId: 'dumbbells', unitWeightKg: 4.5359237, quantity: 2 }],
        },
        {
          name: 'Split squat',
          sets: 3,
          repetitions: '8 each side',
          perSide: true,
          loadKind: 'bodyweight' as const,
        },
        { name: 'Row', repetitions: '8–10' },
      ],
    };
    expect(workoutIcon(strength)).toBe('strength_training');
    const scan = workoutScan(null, strength, 'imperial', []);
    const detail = renderToStaticMarkup(scan?.detail);
    expect(detail).toMatch(
      /Dumbbells.*Carry.*2 × 10 lb.*Split squat.*3 × 8 each side.*Bodyweight.*Row.*8–10.*Not set/,
    );
    expect(detail).not.toContain('each side each side');
    expect(detail).not.toContain('0 kg');
    expect(workoutScan(strength, { ...strength, title: 'Renamed' }, 'metric', [])).toBeNull();
  });

  const id = 'a4e7a5a4-a36b-443e-8ec2-09f03d31ef96';
  const proposal = proposalDetailsSchema.parse({
    id,
    digest: 'c'.repeat(64),
    status: 'pending',
    createdAt: '2026-10-12T10:00:00Z',
    summary: 'Adjust recovery week',
    warnings: [],
    changes: changes(3),
  });
  const ready = proposalReviewSchema.parse({
    id,
    expiresAt: '2026-10-19T10:00:00Z',
    applicability: 'ready',
    contextChanges: [],
    conflicts: [],
    currentContextDigest: 'a'.repeat(64),
  });

  it('only ordinary, ready edits can skip the additional acknowledgement', () => {
    expect(isOrdinaryProposal(proposal, ready)).toBe(true);
    expect(isOrdinaryProposal(proposal, null)).toBe(false);
    expect(isOrdinaryProposal(proposal, { ...ready, id: crypto.randomUUID() })).toBe(false);
    const specializedReview = { ...ready, extraEvidence: { source: 'New evidence' } };
    expect(isOrdinaryProposal(proposal, specializedReview)).toBe(false);
    expect(isOrdinaryProposal(proposal, { ...ready, applicability: 'review-required' })).toBe(
      false,
    );
    expect(isOrdinaryProposal(proposal, { ...ready, applicability: 'conflict' })).toBe(false);
    expect(isOrdinaryProposal({ ...proposal, athleteReported: true }, ready)).toBe(false);
    const last = proposal.changes[2]!;
    if (last.entity !== 'workout') throw new Error('Expected workout');
    const deletion = { ...last, before: last.after, after: null };
    expect(
      isOrdinaryProposal(
        { ...proposal, changes: [...proposal.changes.slice(0, 2), deletion] },
        ready,
      ),
    ).toBe(false);
  });

  it('preserves row identity before filtering without modifying the reviewed records', () => {
    const [first, second] = proposal.changes;
    const items = proposalReviewItems([first!, first!, second!]);
    expect(items.map((row) => row.reviewIndex)).toEqual([0, 1, 2]);
    expect(items.filter((row) => row.id === second!.id)[0]?.reviewIndex).toBe(2);
    expect(first).not.toHaveProperty('reviewIndex');
  });
});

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

  const plannedLoadOf = (
    weekStarts: string[],
    movedOutWorkouts: PlannedLoad['movedOutWorkouts'] = [],
  ): PlannedLoad => ({
    weeks: weekStarts.map((weekStart) => ({
      weekStart,
      now: sessionVolume([]),
      afterProposal: sessionVolume([
        { sport: 'running', durationSeconds: 3600, distanceMeters: 10000 },
      ]),
    })),
    movedOutWorkouts,
  });
  const loadsIn = (html: string) => html.match(/Planned load, now to after proposal/g) ?? [];
  const weeksOfTen = ['2026-12-28', '2027-01-04'];

  it('starts all dated weeks closed in a short multi-week review, including while load is pending', () => {
    const records = changes(11);
    const pending = render(records, false);
    expect(pending.match(/class="proposal-week-heading"/g)).toHaveLength(3);
    expect(pending).not.toContain('Synthetic result');
    const load = plannedLoadOf([...weeksOfTen, '2027-01-11']);
    const html = render(records, false, load);
    expect(html.match(/class="proposal-week-duration"/g)).toHaveLength(3);
    expect(html).not.toContain('proposal-week-load');
    expect(html).not.toContain('Synthetic result');
    expect(render(records, true, load).match(/class="proposal-diff"/g)).toHaveLength(11);
  });

  it('does not count the plans group as a second week', () => {
    const html = render([...changes(1, 'plan'), ...changes(3)], false);
    expect(html.match(/class="proposal-diff"/g)).toHaveLength(4);
  });

  it('uses the tallest day across the full review even when the peak week is filtered out', () => {
    const load = plannedLoadOf(weeksOfTen);
    for (const [index, week] of load.weeks.entries()) {
      week.dailyDurationSeconds = [
        {
          date: week.weekStart,
          now: { value: index === 0 ? 7200 : 0, knownCount: 1, missingCount: 0 },
          afterProposal: week.afterProposal.durationSeconds,
        },
      ];
    }
    expect(chartPeakSeconds(load.weeks)).toBe(7200);
    const filtered = render(changes(10).slice(-1), true, load);
    expect(filtered).toContain('height:50%');
    expect(filtered).toContain('1h more training');
    expect(filtered).not.toContain('Week of 28 Dec 2026');
    expect(render(changes(50), false, load)).not.toContain('proposal-day-chart');
  });

  it('omits a time difference for partial, unknown and unchanged planned time', () => {
    const week = plannedLoadOf(weeksOfTen).weeks[0]!;
    expect(durationDelta(null, 600)).toBeNull();
    expect(durationDelta(0, 600)).toBe(600);
    expect(durationDelta(600, 0)).toBe(-600);
    week.now.durationSeconds = { value: 900, knownCount: 1, missingCount: 1 };
    expect(weekTimeChange(week)).toBeNull();
    week.now.durationSeconds = { value: null, knownCount: 0, missingCount: 1 };
    expect(weekTimeChange(week)).toBeNull();
    week.now.durationSeconds = week.afterProposal.durationSeconds;
    expect(weekTimeChange(week)).toBeNull();
  });

  it('only flattens a short, dated review with one validated week', () => {
    const records = proposalReviewItems(changes(3));
    const oneWeek = plannedLoadOf(['2026-12-28']);
    expect(quickScanWeek(records, oneWeek)).toBe(oneWeek.weeks[0]);
    expect(quickScanWeek(records, null)).toBeNull();
    expect(quickScanWeek(records, plannedLoadOf(weeksOfTen))).toBeNull();
    expect(quickScanWeek(proposalReviewItems(changes(1, 'plan')), oneWeek)).toBeNull();
    expect(quickScanWeek(Array(7).fill(records).flat(), oneWeek)).toBeNull();
  });

  it('shows the planned load of the open weeks only, and of none for a closed proposal', () => {
    const plannedLoad = plannedLoadOf([...weeksOfTen, '2027-01-11']);
    expect(render(changes(1500), true, plannedLoad)).not.toContain('Planned load');
    expect(render(changes(50), false, plannedLoad)).not.toContain('Planned load');
    expect(loadsIn(render(changes(10), true, plannedLoad))).toHaveLength(2);
    expect(render(changes(10), true)).not.toContain('Planned load');
  });

  it('adds a week a workout moves out of, with its load and no edit row', () => {
    const records = changes(10);
    const html = render(
      records,
      true,
      plannedLoadOf(
        ['2026-11-02', ...weeksOfTen],
        [{ workoutId: records[0]!.id, date: '2026-11-05' }],
      ),
    );
    expect(loadsIn(html)).toHaveLength(3);
    expect(html).toContain('Week of 2 Nov 2026');
    expect(html).toContain('1 workout moved out');
    expect(html.match(/class="proposal-diff"/g)).toHaveLength(10);
  });

  it('counts two workouts that leave the same day as two', () => {
    const records = changes(10);
    const html = render(
      records,
      true,
      plannedLoadOf(
        ['2026-11-02', ...weeksOfTen],
        [
          { workoutId: records[0]!.id, date: '2026-11-05' },
          { workoutId: records[1]!.id, date: '2026-11-05' },
        ],
      ),
    );
    expect(html).toContain('2 workouts moved out');
  });

  it('adds no week for a moved workout the filters hide', () => {
    const [hiddenWorkout, ...shown] = changes(10);
    const html = render(
      shown,
      true,
      plannedLoadOf(
        ['2026-11-02', ...weeksOfTen],
        [{ workoutId: hiddenWorkout!.id, date: '2026-11-05' }],
      ),
    );
    expect(html).not.toContain('moved out');
    expect(html).not.toContain('Week of 2 Nov 2026');
  });

  it('keeps a month a workout moves out of, in a proposal with many months', () => {
    const records = changes(201);
    const html = render(
      records,
      true,
      plannedLoadOf([], [{ workoutId: records[0]!.id, date: '2026-05-05' }]),
    );
    expect(html).toContain('May 2026');
    expect(html).toContain('1 workout moved out');
  });
});
