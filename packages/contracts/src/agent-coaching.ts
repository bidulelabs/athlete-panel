import { coachingHistoryItemSchema } from './domain';

// The same projection as planning context, without owner-only visibility flags.
export const agentCoachingHistorySchema = coachingHistoryItemSchema.array().max(10);
