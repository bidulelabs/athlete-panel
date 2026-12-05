import { expect, it } from 'vitest';
import { operationContract } from '@athlete-panel/contracts';

it('loads the course analysis as a read, so no workspace reload follows it', () => {
  expect(operationContract('race-analysis', 'analysis')?.readOnly).toBe(true);
  expect(operationContract('race-analysis', 'settings')?.readOnly).toBeUndefined();
});
