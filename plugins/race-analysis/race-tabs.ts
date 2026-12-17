export const raceTabs = ['course', 'preparation', 'race-day', 'review'] as const;
export const raceTabsWithoutReview = ['course', 'preparation', 'race-day'] as const;
export type RaceTab = (typeof raceTabs)[number];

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
