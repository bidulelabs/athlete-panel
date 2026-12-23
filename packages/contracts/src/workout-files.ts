import { z } from 'zod';
import { exerciseIdSchema } from './domain';

export const fileCleanupActor = 'agent-file-cleanup';
export const workoutFileLimit = 20 * 1024 * 1024;
export const workoutFileTypes = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;
export const libraryFileSchema = z
  .object({
    id: z.uuid(),
    name: z.string().min(1).max(255),
    type: z.enum(workoutFileTypes),
    size: z.number().int().positive().max(workoutFileLimit),
    archived: z.boolean(),
    revision: z.number().int().positive(),
  })
  .strict();
export type LibraryFile = z.infer<typeof libraryFileSchema>;
export const fileTargetSchema = z
  .object({
    workoutId: z.uuid(),
    exerciseId: exerciseIdSchema.nullable(),
    usage: z.enum(['preparation', 'log']),
  })
  .strict();
export const libraryRevisionSchema = libraryFileSchema.pick({ id: true, revision: true });
export type LibraryRevision = z.infer<typeof libraryRevisionSchema>;

export const agentLibraryQuerySchema = z
  .object({
    search: z.string().max(255).default(''),
    format: z.enum(['all', 'images', 'pdf', 'gif']).default('all'),
    offset: z.number().int().min(0).max(2147483647).default(0),
    includeLinks: z.boolean().default(false),
  })
  .strict();
export type AgentLibraryQuery = z.infer<typeof agentLibraryQuerySchema>;
export const agentLibraryResultSchema = z
  .object({
    items: z
      .array(
        libraryFileSchema.extend({
          sha256: z.string().length(64),
          unused: z.boolean().optional(),
        }),
      )
      .max(24),
    nextOffset: z.number().int().nonnegative().nullable(),
    manage: z.boolean(),
    links: z.array(fileTargetSchema.extend({ fileId: z.uuid() })).optional(),
  })
  .strict();

export const attachmentSchema = fileTargetSchema.extend({
  file: libraryFileSchema,
  exerciseName: z.string().nullable(),
});
export type Attachment = z.infer<typeof attachmentSchema>;
export const fileEditSchema = fileTargetSchema.extend({ fileId: z.uuid(), remove: z.boolean() });
export type FileEdit = z.infer<typeof fileEditSchema>;
export const fileUploadSchema = z.object({ idempotencyKey: z.uuid() }).strict();
export const fileOperations = {
  'file-library': {
    readOnly: true,
    input: z
      .object({
        search: z.string().max(255),
        format: z.enum(['all', 'images', 'pdf', 'gif']),
        archived: z.boolean(),
        offset: z.number().int().nonnegative(),
      })
      .strict(),
    output: z.object({ items: z.array(libraryFileSchema), more: z.boolean() }),
  },
  'file-uses': {
    readOnly: true,
    input: z.object({ id: z.uuid() }).strict(),
    output: z.array(
      fileTargetSchema.extend({ title: z.string(), exerciseName: z.string().nullable() }),
    ),
  },
  'manage-file': {
    input: z
      .object({
        id: z.uuid(),
        revision: z.number().int().positive(),
        action: z.enum(['archive', 'restore', 'delete']),
        confirm: z.boolean(),
        idempotencyKey: z.uuid(),
      })
      .strict(),
    output: z.object({ ok: z.boolean() }),
  },
  'workout-files': {
    readOnly: true,
    input: z
      .object({ workoutIds: z.array(z.uuid()).max(200), preparationOnly: z.boolean() })
      .strict(),
    output: z.array(attachmentSchema),
  },
} as const;
