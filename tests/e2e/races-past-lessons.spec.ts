import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { ownerCommand, signIn } from './race-helpers';

const dayInMilliseconds = 24 * 60 * 60 * 1000;
const day = (milliseconds: number) => new Date(milliseconds).toISOString().slice(0, 10);

async function createRaceOn(page: Page, baseURL: string, title: string, date: string) {
  const id = randomUUID();
  await ownerCommand(page, baseURL, {
    action: 'event.create',
    values: { id, title, date, kind: 'race', notes: '' },
  });
  return id;
}

async function reviewedPastRace(page: Page, baseURL: string, lessons: string[]) {
  // A race inside a plan's weeks also shows on that plan's pages, so keep these well
  // before the earliest plan any suite schedules; 3650 days ends in December 2019.
  const date = day(Date.UTC(2010, 0, 1) + Math.floor(Math.random() * 3650) * dayInMilliseconds);
  const title = `Spring 10 km ${randomUUID().slice(0, 8)}`;
  const pastRaceId = await createRaceOn(page, baseURL, title, date);
  await page.goto(`/races?race=${pastRaceId}`);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Start the review' }).click();
  await expect(page.getByRole('heading', { name: 'Lessons for the next race' })).toBeVisible();
  const response = await page.request.get(`/api/workspace?from=${date}&to=${date}`);
  const review = (await response.json()).state.raceReviews.find(
    (candidate: { eventId: string }) => candidate.eventId === pastRaceId,
  );
  await ownerCommand(page, baseURL, {
    action: 'raceReview.update',
    id: review.id,
    expectedRevision: review.revision,
    values: {
      lessons: lessons.map((text, index) => ({
        id: randomUUID(),
        kind: index === 0 ? 'change' : 'repeat',
        text,
      })),
    },
  });
  return { pastRaceId, title, date };
}

const openPreparation = async (page: Page, raceId: string) => {
  await page.goto(`/races?race=${raceId}`);
  await page.getByRole('tab', { name: 'Preparation', exact: true }).click();
  await expect(page.getByLabel('Target', { exact: true })).toBeVisible();
};

test('Preparation shows the lessons of the last reviewed race before it, and not its own', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'dark');
  const { pastRaceId, title, date } = await reviewedPastRace(page, baseURL!, [
    'Eat before the first climb',
    'Keep the poles in the pack until the ridge',
  ]);
  const nextRaceId = await createRaceOn(
    page,
    baseURL!,
    'Autumn 21 km',
    day(Date.parse(date) + dayInMilliseconds),
  );

  await openPreparation(page, nextRaceId);
  const lessons = page.getByRole('region', { name: `Lessons from ${title}` });
  await expect(lessons).toContainText('Eat before the first climb');
  await expect(lessons).toContainText('Keep the poles in the pack until the ridge');
  await expect(lessons.getByRole('link', { name: 'Open its review' })).toHaveAttribute(
    'href',
    `/races?race=${pastRaceId}&tab=review`,
  );

  await lessons.getByRole('link', { name: 'Open its review' }).click();
  await expect(page.getByRole('tab', { name: 'Review', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'Lessons for the next race' })).toBeVisible();

  await openPreparation(page, pastRaceId);
  await expect(page.getByRole('region', { name: `Lessons from ${title}` })).toHaveCount(0);
});

test('Preparation shows no lessons for a race dated before the reviewed one', async ({
  page,
  baseURL,
}) => {
  await signIn(page, 'light');
  await reviewedPastRace(page, baseURL!, ['Start slower']);
  const earlierRaceId = await createRaceOn(page, baseURL!, 'Winter 5 km', '2000-01-01');

  await openPreparation(page, earlierRaceId);
  await expect(page.getByRole('region', { name: /Lessons from/ })).toHaveCount(0);
});
