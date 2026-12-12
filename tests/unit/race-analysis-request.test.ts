import { expect, it } from 'vitest';
import { operationContract } from '@athlete-panel/contracts';

it('loads the course analysis and its waypoints as reads, so no workspace reload follows them', () => {
  expect(operationContract('race-analysis', 'analysis')?.readOnly).toBe(true);
  expect(operationContract('race-analysis', 'course-waypoints')?.readOnly).toBe(true);
  expect(operationContract('race-analysis', 'settings')?.readOnly).toBeUndefined();
});
