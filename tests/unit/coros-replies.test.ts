import { describe, expect, it } from 'vitest';
import {
  MCP_MARKERS,
  parseDailyHealth,
  parseSleepOverview,
  readMcpReply,
} from '../../plugins/coros/mcp';
import { readActivityPage, readAnalyseDays } from '../../plugins/coros/normalize';

const activity = {
  startTime: 1765900800,
  sportType: 100,
  date: 20251216,
  name: 'Easy run',
};

describe('COROS replies this app cannot read', () => {
  it('reads an empty period as no activity', () => {
    expect(readActivityPage({ count: 0 }, '1')).toEqual({ activities: [], pages: 0 });
    expect(readActivityPage({ dataList: [], totalPage: 1 }, '1').activities).toEqual([]);
  });

  it('rejects an activity list it cannot read', () => {
    expect(() => readActivityPage({ items: [activity] }, '1')).toThrow(/cannot read/);
    expect(() => readActivityPage({ dataList: [{ start: 1 }] }, '1')).toThrow(/cannot read/);
    expect(readActivityPage({ dataList: [activity], totalPage: 3 }, '1')).toMatchObject({
      pages: 3,
      activities: [{ title: 'Easy run' }],
    });
  });

  it('rejects health days it cannot read', () => {
    expect(() => readAnalyseDays({ days: [] })).toThrow(/cannot read/);
    expect(() => readAnalyseDays({ dayList: [{ day: '2026-12-16', rhr: 45 }] })).toThrow(
      /cannot read/,
    );
    expect(readAnalyseDays({ dayList: [], t7dayList: [] })).toEqual([]);
    expect(readAnalyseDays({ dayList: [{ happenDay: 20261216 }] })).toHaveLength(1);
  });

  it('rejects an MCP reply in an unknown wording', () => {
    const read = (text: string) =>
      readMcpReply(text, parseSleepOverview(text, '1'), MCP_MARKERS.sleepOverview, 'sleep');
    expect(read('No sleep overview data found.')).toEqual([]);
    expect(read('2026-12-16\nNaps Total: 27 min')).toEqual([]);
    expect(read('2026-12-16\nSleep detail for this day is not available yet.')).toEqual([]);
    expect(() => read('Sleep on 16 December: score 80')).toThrow(/cannot read/);
  });

  it('rejects renamed labels under a date heading it still recognises', () => {
    const renamed = [
      ['2026-12-16\nNight rating: 80', MCP_MARKERS.sleepOverview],
      ['--- 20261216 ---\nPaces: 9000', MCP_MARKERS.dailyHealth],
      ['2026-12-16\nAcute: 120', MCP_MARKERS.trainingLoad],
    ] as const;
    for (const [text, marker] of renamed)
      expect(() => readMcpReply(text, [], marker, 'a reply')).toThrow(/cannot read/);
  });

  it('reads the average stress in both wordings', () => {
    for (const line of ['Stress: Avg 31', 'Average Stress: 31'])
      expect(
        parseDailyHealth(`--- 20261216 ---\n${line}\nRelaxed: 9h 40m (91%)`, '1'),
      ).toMatchObject([{ metric: 'stress', value: 31 }]);
  });
});
