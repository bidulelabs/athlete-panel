import { z } from 'zod';
import type { PublicAgentCommand } from '../../packages/contracts/src/agent-operations';

export type VerifiedSetup = {
  origin: string;
  folder: string;
  catalog: unknown;
  protocol: number;
  version: string;
  id: string;
  inventory: string;
};
export type CommandTable = Record<
  string,
  Pick<PublicAgentCommand, 'help' | 'kind' | 'args' | 'limit'>
>;
const reserved = new Set([
  'connect',
  'connect-cancel',
  'discover',
  'configure',
  'disconnect',
  'access',
  'context',
  'coaching-history',
  'file-download',
  'race-matches',
  'source-info',
  'history',
  'propose',
  'propose-check',
  'grant',
  'revoke',
  'renew',
  'apply',
  'review',
  'details',
  'reject',
  'undo',
  'connection',
  'approve-connection',
  'deny-connection',
  'workout-dates',
  'switch-role',
  'preview-role',
  'download-gpx',
  'outcome-decisions',
  'decision-visibility',
  'import-inspect',
  'import-preview',
  'import-apply',
  'inactive-grants',
  'pending-proposals',
  'past-proposals',
  'reject-proposals',
  'pending-races',
  'proposal-inbox',
]);
const label = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,99}$/);
const command = z
  .object({
    id: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,62}$/)
      .refine(
        (id) =>
          !reserved.has(id) && !id.startsWith('history-') && !Object.hasOwn(Object.prototype, id),
      ),
    protocol: z.literal(1),
    transport: z.literal('json-post'),
    owner: label,
    capability: label,
    input: label,
    output: label,
    sensitive: z.array(label).max(64),
    help: z
      .string()
      .min(1)
      .max(2048)
      .refine((text) => !/\p{Cc}/u.test(text)),
    args: z.enum(['file', 'filters', 'race']),
    kind: z.enum(['read', 'proposal']),
    limit: z.int().positive().max(262144),
  })
  .strict();

export function verifiedCommands(setup: VerifiedSetup): CommandTable {
  const parsed = z.array(command).max(512).safeParse(setup.catalog);
  if (
    setup.protocol !== 1 ||
    !parsed.success ||
    new Set(parsed.data.map((c) => c.id)).size !== parsed.data.length
  )
    throw new Error('Unsupported or invalid signed command catalog. Refresh the trusted launcher.');
  return Object.fromEntries(parsed.data.map((c) => [c.id, c]));
}
