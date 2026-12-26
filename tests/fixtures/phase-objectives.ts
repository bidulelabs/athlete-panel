import type { PhaseObjective, ObjectiveValues } from '@athlete-panel/contracts';
export const phaseId = '74ac24bf-71f4-4c72-87d7-aa250418a223';
export const objectiveId = '9c9b692a-d19b-4e31-b0ae-71c3345f541d';
export const hillGap = {
  title: 'Hill repeat gap',
  startDate: '2027-01-04',
  reviewFrom: '2027-01-25',
  reviewDate: '2027-01-31',
  method:
    'Run four 500 m climbs on Quarry Hill with 2 min recovery. Compare the fastest and slowest times.',
  rationale: 'A smaller gap helps me pace sustained climbs evenly.',
  measure: { kind: 'measurable', unit: '%', direction: 'lower', baseline: 12, target: 8 },
  source: null,
  race: null,
} satisfies ObjectiveValues;
export const hillObjective: PhaseObjective = {
  ...hillGap,
  id: objectiveId,
  revision: 1,
  phaseId,
  phaseRevision: 1,
  status: 'active',
};
