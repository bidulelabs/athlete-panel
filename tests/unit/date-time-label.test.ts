import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { dateTimeLabel } from '@athlete-panel/ui';
import { OfflineCalendarDetails } from '../../plugins/calendar/offline/details';

beforeAll(() => {
  process.env.TZ = 'Europe/Paris';
});

describe('dateTimeLabel', () => {
  it('writes the day, the short month and the 24 hour time in the given zone', () => {
    expect(dateTimeLabel('2026-12-05T14:24:11Z', 'Europe/Paris')).toBe('5 Dec 2026, 15:24');
    expect(dateTimeLabel('2026-12-05T14:24:11Z', 'America/Los_Angeles')).toBe('5 Dec 2026, 06:24');
  });

  it('shows the hour after midnight as 00 and the next day', () => {
    expect(dateTimeLabel('2026-12-05T23:30:00Z', 'Europe/Paris')).toBe('6 Dec 2026, 00:30');
  });

  it('shows afternoon hours on the 24 hour clock', () => {
    expect(dateTimeLabel('2026-07-14T21:05:00Z', 'UTC')).toBe('14 Jul 2026, 21:05');
  });

  it('writes September as Sept', () => {
    expect(dateTimeLabel('2026-09-15T14:24:00Z', 'Europe/Paris')).toBe('15 Sept 2026, 16:24');
  });

  it('keeps the browser zone when none is given', () => {
    expect(dateTimeLabel('2026-12-05T14:24:11Z')).toBe('5 Dec 2026, 15:24');
    expect(dateTimeLabel('2026-07-14T21:05:00Z')).toBe('14 Jul 2026, 23:05');
  });

  it('accepts a Date and epoch milliseconds', () => {
    expect(dateTimeLabel(new Date('2026-12-05T14:24:11Z'), 'UTC')).toBe('5 Dec 2026, 14:24');
    expect(dateTimeLabel(Date.parse('2026-12-05T14:24:11Z'), 'UTC')).toBe('5 Dec 2026, 14:24');
  });
});

describe('offline calendar details', () => {
  it('writes both deadlines with the shared date and time format', () => {
    const html = renderToStaticMarkup(
      createElement(OfflineCalendarDetails, {
        saved: {
          from: '2026-12-01',
          to: '2026-12-31',
          savedAt: Date.parse('2026-12-05T14:24:11Z'),
          expiresAt: Date.parse('2026-12-12T14:24:11Z'),
        },
        onRemove: async () => {},
      }),
    );
    expect(html).toContain('Updated 5 Dec 2026, 15:24');
    expect(html).toContain('Offline access until 12 Dec 2026, 15:24');
  });
});
