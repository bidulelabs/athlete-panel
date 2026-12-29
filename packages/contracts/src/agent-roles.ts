import { matchingGrantSchema } from './race-matching';
import { z } from 'zod';
import { activityComparisonGrantSchema } from './activity-comparison';
import { dateSchema, historyScopeSchema, planningScopeSchema } from './domain';

import { agentRoleSchema, agentAccessSchema } from './domain';
export type AgentRole = z.infer<typeof agentRoleSchema>;
const range = z
  .object({ from: dateSchema, to: dateSchema })
  .strict()
  .refine((v) => v.from <= v.to);
const fileSelection = planningScopeSchema.shape.workoutFiles.unwrap().shape.shared;
const boundaries = {
  workoutDates: planningScopeSchema.shape.workoutDates,
  recordings: activityComparisonGrantSchema.shape.recordings.optional(),
  files: z.union([z.literal('all'), fileSelection.refine((v) => v.length > 0)]).optional(),
  races: planningScopeSchema.shape.raceIds,
  pastRaces: range.safeExtend({ raceIds: matchingGrantSchema.shape.raceIds }).optional(),
  injuries: range.optional(),
};
const roleFields = {
  terms: z.literal(1),
  role: agentRoleSchema,
  weekStartsOn: historyScopeSchema.shape.weekStartsOn,
  ...boundaries,
};
function hasSelections(v: z.infer<z.ZodObject<typeof boundaries>>) {
  return !!(v.workoutDates || v.recordings || v.files || v.races || v.pastRaces || v.injuries);
}
export const roleScopeSchema = z
  .object({
    version: z.literal(4),
    decisionId: z.uuid(),
    demo: z.boolean(),
    approvedOn: dateSchema,
    ...roleFields,
  })
  .strict()
  .refine((v) => {
    if (v.role !== 'Full coaching' || v.demo) return !hasSelections(v);
    return !!(
      v.files &&
      v.recordings &&
      v.workoutDates &&
      (!v.injuries || v.injuries.to <= v.approvedOn) &&
      (!v.pastRaces || v.pastRaces.to <= v.approvedOn)
    );
  }, 'The selected boundaries do not match this role or its approved dates.');
export type RoleScope = z.infer<typeof roleScopeSchema>;

export const AGENT_PROTOCOL = 1;
export const AGENT_PROTOCOL_HEADER = 'X-Athlete-Panel-Protocol';

export const agentDiscoverySchema = z
  .object({
    protocol: z.literal(AGENT_PROTOCOL),
    role: agentRoleSchema,
    terms: z.literal(1),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    expiresAt: z.iso.datetime(),
    access: agentAccessSchema,
    commands: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)).max(512),
    catalog: z.literal('catalog.json'),
    schemas: z.literal('contracts.json'),
    skills: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,99}$/)),
  })
  .strict();

const review = z.string().regex(/^[a-f0-9]{64}$/);
export const pairingRoleSchema = z
  .object({
    kind: z.literal('pair'),
    id: z.uuid(),
    ...roleFields,
    reviewedAt: z.iso.datetime(),
    expiresInHours: z.union([
      z.literal(1),
      z.literal(4),
      z.literal(24),
      z.literal(168),
      z.literal(720),
    ]),
    label: z.string().trim().min(1).max(100),
  })
  .strict()
  .refine((c) => c.role === 'Full coaching' || !hasSelections(c));
export type RoleReviewInput = z.infer<typeof pairingRoleSchema>;
export const rolePreviewSchema = z
  .object({ role: agentRoleSchema, review, access: agentAccessSchema, expiresAt: z.iso.datetime() })
  .strict();
export type RolePreview = z.infer<typeof rolePreviewSchema>;
export const roleConfirmationSchema = z
  .object({
    choice: pairingRoleSchema,
    code: z.string().regex(/^[A-F0-9]{4}-[A-F0-9]{4}$/),
    review,
  })
  .strict();
