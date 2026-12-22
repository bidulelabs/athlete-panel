import type { RaceType } from '@athlete-panel/contracts';

export type RaceTab = 'course' | 'pacing' | 'preparation' | 'race-day' | 'review';

const trailTabs = ['course', 'preparation', 'race-day'] as const;
const trailTabsWithReview = ['course', 'preparation', 'race-day', 'review'] as const;
const cyclingTabs = ['course', 'pacing', 'preparation', 'race-day'] as const;
const cyclingTabsWithReview = ['course', 'pacing', 'preparation', 'race-day', 'review'] as const;
const roadTabs = ['preparation'] as const;
const roadTabsWithReview = ['preparation', 'review'] as const;

export const isRoadRace = (race: { raceType?: RaceType }) => race.raceType === 'road';
/** A cycling race keeps the trail tabs and adds Pacing, where the plan is made in watts. */
export const isCyclingRace = (race: { raceType?: RaceType }) => race.raceType === 'cycling';

export function raceTabsFor(
  race: { raceType?: RaceType },
  reviewIsOpen: boolean,
): readonly [RaceTab, ...RaceTab[]] {
  if (isRoadRace(race)) return reviewIsOpen ? roadTabsWithReview : roadTabs;
  if (isCyclingRace(race)) return reviewIsOpen ? cyclingTabsWithReview : cyclingTabs;
  return reviewIsOpen ? trailTabsWithReview : trailTabs;
}

export const tabOrFirst = (tabs: readonly RaceTab[], tab: RaceTab) =>
  tabs.includes(tab) ? tab : tabs[0]!;

export type RaceDestination = RaceTab | 'scenarios' | 'nutrition' | 'race-card';
export type PreparationSection = 'scenarios' | 'nutrition';

export const renamedRaceTabs = {
  scenarios: 'preparation',
  nutrition: 'preparation',
  'race-card': 'race-day',
} as const;

export function destinationOpening(destination: RaceDestination): {
  tab: RaceTab;
  section: PreparationSection | null;
  card: boolean;
} {
  if (destination === 'scenarios' || destination === 'nutrition')
    return { tab: 'preparation', section: destination, card: false };
  if (destination === 'race-card') return { tab: 'race-day', section: null, card: true };
  return { tab: destination, section: null, card: false };
}

export const reviewTabIsOpen = (raceDate: string, today: string, hasReview: boolean) =>
  hasReview || raceDate <= today;

export function openingFromSearch(search: string) {
  const requested = new URLSearchParams(search).get('tab');
  return destinationOpening(
    requested === 'scenarios' || requested === 'nutrition' || requested === 'race-card'
      ? requested
      : 'course',
  );
}
