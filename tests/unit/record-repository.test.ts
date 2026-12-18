import { expect, it } from 'vitest';
import { RecordRepository } from '../../packages/host/src/records';

it('accepts a single identifier for both the record schema and the read relation', () => {
  expect(() => new RecordRepository('activity_records', {}, 'visible_records')).not.toThrow();
  for (const name of ['', 'other.records', 'UpperCase', '2records', 'invalid-name']) {
    expect(() => new RecordRepository(name, {})).toThrow('Invalid schema');
    expect(() => new RecordRepository('activity_records', {}, name)).toThrow(
      'Invalid read relation',
    );
  }
});
