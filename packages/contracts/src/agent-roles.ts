import { matchingGrantSchema } from './race-matching';
import { z } from 'zod';
import { activityComparisonGrantSchema } from './activity-comparison';
import { dateSchema, grantScopeSchema, historyScopeSchema, planningScopeSchema } from './domain';
import { raceHistoryGrantSchema } from './race-history';

import { agentRoleSchema, agentAccessSchema } from './domain';
export type AgentRole = z.infer<typeof agentRoleSchema>;
const range = z
  .object({ from: dateSchema, to: dateSchema })
  .strict()
  .refine((v) => v.from <= v.to);
const fileSelection = planningScopeSchema.shape.workoutFiles.unwrap().shape.shared;
export const roleScopeSchema = z
  .object({
    version: z.literal(3),
    decisionId: z.uuid(),
    terms: z.literal(1),
    role: agentRoleSchema,
    approvedOn: dateSchema,
    history: z
      .object({
        from: dateSchema.nullable(),
        to: dateSchema,
        categories: historyScopeSchema.shape.categories.refine((c) => c.length > 0),
        weekStartsOn: historyScopeSchema.shape.weekStartsOn,
      })
      .strict(),
    planning: z
      .object({
        from: dateSchema,
        to: dateSchema.nullable(),
        workoutDates: planningScopeSchema.shape.workoutDates,
      })
      .strict()
      .nullable(),
    recordings: activityComparisonGrantSchema.shape.recordings.optional(),
    files: z.union([z.literal('all'), fileSelection.refine((v) => v.length > 0)]).optional(),
    races: planningScopeSchema.shape.raceIds,
    matchingRaceIds: matchingGrantSchema.shape.raceIds.optional(),
    pastRaces: z
      .object({
        from: dateSchema,
        to: dateSchema,
        raceIds: raceHistoryGrantSchema.shape.raceIds,
        creation: range.optional(),
      })
      .strict()
      .optional(),
    injuries: range.optional(),
  })
  .strict()
  .refine(
    ({
      role,
      approvedOn,
      history: h,
      planning: p,
      recordings,
      files,
      races,
      pastRaces,
      matchingRaceIds,
      injuries,
    }) => {
      if (
        (role === 'Analyse') !== (p === null) ||
        (h.from && h.from > h.to) ||
        h.to > approvedOn ||
        (p?.to && p.from > p.to)
      )
        return false;
      if (
        role !== 'Full coaching' &&
        (recordings ||
          files ||
          races ||
          pastRaces ||
          matchingRaceIds ||
          injuries ||
          p?.workoutDates)
      )
        return false;
      if (
        role === 'Full coaching' &&
        (!files || !!recordings !== h.categories.includes('activities'))
      )
        return false;
      if (injuries && (injuries.to > h.to || (h.from && injuries.from < h.from))) return false;
      if (
        pastRaces &&
        (pastRaces.from > pastRaces.to ||
          pastRaces.to > h.to ||
          (h.from && pastRaces.from < h.from))
      )
        return false;
      const dates = p?.workoutDates;
      return (
        !dates ||
        !!(
          p &&
          h.categories.includes('training') &&
          p.from === approvedOn &&
          h.to === approvedOn &&
          (!h.from || (dates.from && dates.from >= h.from)) &&
          (!p.to || (dates.to && dates.to <= p.to))
        )
      );
    },
    'The selected boundaries do not match this role or its approved dates.',
  );
export type RoleScope = z.infer<typeof roleScopeSchema>;
export const storedGrantScopeSchema = z.union([roleScopeSchema, grantScopeSchema]);
export type StoredGrantScope = z.infer<typeof storedGrantScopeSchema>;

export const agentDiscoverySchema = z
  .object({
    protocol: z.literal(1),
    role: agentRoleSchema.nullable(),
    terms: z.literal(1).nullable(),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    expiresAt: z.iso.datetime(),
    access: grantScopeSchema,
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
    terms: z.literal(1),
    role: agentRoleSchema,
    reviewedAt: z.iso.datetime(),
    expiresInHours: z.union([
      z.literal(1),
      z.literal(4),
      z.literal(24),
      z.literal(168),
      z.literal(720),
    ]),
    label: z.string().trim().min(1).max(100),
    weekStartsOn: historyScopeSchema.shape.weekStartsOn,
    workoutDates: planningScopeSchema.shape.workoutDates,
    recordings: roleScopeSchema.shape.recordings,
    files: roleScopeSchema.shape.files,
    races: roleScopeSchema.shape.races,
    pastRaces: z
      .object({ from: dateSchema, to: dateSchema, raceIds: matchingGrantSchema.shape.raceIds })
      .strict()
      .optional(),
    injuries: roleScopeSchema.shape.injuries,
  })
  .strict()
  .refine(
    (c) =>
      c.role === 'Full coaching' ||
      !(c.files || c.recordings || c.races || c.injuries || c.pastRaces || c.workoutDates),
  );
export const switchingRoleSchema = z
  .object({
    kind: z.literal('switch'),
    id: z.uuid(),
    terms: z.literal(1),
    role: agentRoleSchema,
    renewal: review,
  })
  .strict();
export const roleReviewInputSchema = z.discriminatedUnion('kind', [
  pairingRoleSchema,
  switchingRoleSchema,
]);
export type RoleReviewInput = z.infer<typeof roleReviewInputSchema>;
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
export const roleSwitchSchema = z.object({ choice: switchingRoleSchema, review }).strict();
