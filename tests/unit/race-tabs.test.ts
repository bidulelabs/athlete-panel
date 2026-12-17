import { describe, expect, it } from 'vitest';
import {
  destinationOpening,
  openingFromSearch,
  raceTabs,
  renamedRaceTabs,
  reviewTabIsOpen,
} from '../../plugins/race-analysis/race-tabs';
import { tabFromSearch } from '../../packages/ui/src/hooks/use-tab-in-address';

describe('race tabs', () => {
  it('keeps four tabs', () => {
    expect(raceTabs).toEqual(['course', 'preparation', 'race-day', 'review']);
  });

  it('opens the fold, the card or the tab each destination names', () => {
    expect(destinationOpening('scenarios')).toEqual({
      tab: 'preparation',
      section: 'scenarios',
      card: false,
    });
    expect(destinationOpening('nutrition')).toEqual({
      tab: 'preparation',
      section: 'nutrition',
      card: false,
    });
    expect(destinationOpening('race-card')).toEqual({ tab: 'race-day', section: null, card: true });
    expect(destinationOpening('race-day')).toEqual({ tab: 'race-day', section: null, card: false });
    expect(destinationOpening('review')).toEqual({ tab: 'review', section: null, card: false });
  });

  it('sends the addresses of the three removed tabs to their new place', () => {
    for (const removed of ['scenarios', 'nutrition', 'race-card'] as const) {
      const opening = openingFromSearch(`?race=abc&tab=${removed}`);
      expect(opening.tab).toBe(renamedRaceTabs[removed]);
      expect(tabFromSearch(raceTabs, `?tab=${removed}`, renamedRaceTabs)).toBe(opening.tab);
    }
    expect(openingFromSearch('?tab=preparation')).toEqual({
      tab: 'course',
      section: null,
      card: false,
    });
    expect(openingFromSearch('')).toEqual({ tab: 'course', section: null, card: false });
  });

  it('shows Review from the race date, or when a review exists', () => {
    expect(reviewTabIsOpen('2027-08-29', '2027-08-28', false)).toBe(false);
    expect(reviewTabIsOpen('2027-08-29', '2027-08-29', false)).toBe(true);
    expect(reviewTabIsOpen('2027-08-29', '2027-09-02', false)).toBe(true);
    expect(reviewTabIsOpen('2027-08-29', '2027-08-01', true)).toBe(true);
  });
});
