import { describe, expect, it } from 'vitest';
import { MCP_MARKERS, parseSleepOverview, readMcpReply } from '../../plugins/coros/mcp';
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
    expect(read('2026-12-16\nNap only')).toEqual([]);
    expect(() => read('Sleep on 16 December: score 80')).toThrow(/cannot read/);
  });
});
