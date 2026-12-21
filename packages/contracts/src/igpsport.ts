import { z } from 'zod';
import { dateSchema, timestampSchema } from './domain';

/**
 * How the server keeps the iGPSPORT session alive after the owner signs in once.
 * `refresh-token` keeps no password; `stored-password` is only reached when the
 * provider returns no refresh token and the owner accepts storing the password.
 */
export const igpsportAuthModeSchema = z.enum(['refresh-token', 'stored-password']);
export type IgpsportAuthMode = z.infer<typeof igpsportAuthModeSchema>;

export const igpsportAccountSchema = z.string().trim().min(3).max(255);
/** Never logged, never returned to a client and never kept once a refresh token works. */
export const igpsportPasswordSchema = z.string().min(1).max(256);

export const igpsportConnectionSchema = z
  .object({
    connected: z.boolean(),
    accountLabel: z.string().max(255).nullable(),
    authMode: igpsportAuthModeSchema.nullable(),
    paused: z.boolean(),
    lastSyncAt: timestampSchema.nullable(),
  })
  .strict();
export type IgpsportConnection = z.infer<typeof igpsportConnectionSchema>;

const count = z.number().int().nonnegative();
export const igpsportRunSchema = z
  .object({
    imported: count,
    updated: count,
    skipped: count,
    failed: count,
    issues: z.array(z.string().max(400)).max(10),
    finishedAt: timestampSchema,
  })
  .strict();
export type IgpsportRun = z.infer<typeof igpsportRunSchema>;

export const igpsportStatusSchema = igpsportConnectionSchema
  .extend({
    importedFrom: dateSchema.nullable(),
    importedTo: dateSchema.nullable(),
    knownRides: count,
    syncing: z.boolean(),
    lastRun: igpsportRunSchema.nullable(),
    error: z.string().max(400).nullable(),
  })
  .strict();
export type IgpsportStatus = z.infer<typeof igpsportStatusSchema>;

export const igpsportConnectResultSchema = z
  .object({ status: igpsportStatusSchema, passwordRetained: z.boolean() })
  .strict();

/** Result of importing one original FIT file, by sync or by owner upload. */
export const igpsportFileImportSchema = z
  .object({
    outcome: z.enum(['imported', 'updated', 'unchanged']),
    activityId: z.uuid(),
    title: z.string().max(512),
    localDate: dateSchema,
    routeStored: z.boolean(),
  })
  .strict();
export type IgpsportFileImport = z.infer<typeof igpsportFileImportSchema>;
