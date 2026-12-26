import { conditionRecordSchema, type ConditionRecord } from '@athlete-panel/contracts';
import { RecordRepository } from '../../packages/host/src/records';
import {
  activitySchema,
  healthRecordSchema,
  type Activity,
  type HealthRecord,
} from '@athlete-panel/contracts';
export const recordsRepository = new RecordRepository<Activity | HealthRecord | ConditionRecord>(
  'activity_records',
  {
    condition: conditionRecordSchema,
    activity: activitySchema,
    health: healthRecordSchema,
  },
  'visible_records',
);
