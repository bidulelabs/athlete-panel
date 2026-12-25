import { z } from 'zod';

export const reviewPath = /^docs\/images\/([a-z0-9][a-z0-9-]*)\/ui-review\.json$/;
export const viewports = {
  desktop: { width: 1440, height: 1000 },
  mobile: { width: 390, height: 844 },
};
export const themes = ['light', 'dark'] as const;
export type Device = keyof typeof viewports;
export const devices = Object.keys(viewports) as Device[];
export const pairs = [
  ['before', 'after'],
  ['before-interaction', 'interaction'],
  ['before-empty', 'empty'],
] as const;
export type State = (typeof pairs)[number][number];
export const captureRoot = (head: string) => '.runtime/ui-review/' + head;
export const comparisonsFile = 'ui-comparisons.json';

const selector = z.string().trim().min(1);
const scene = z
  .object({
    path: z.string().regex(/^\/(?!\/)[^\\\s]*$/),
    click: z.array(selector).optional(),
    ready: selector,
  })
  .strict();

export const reviewSchema = z
  .object({
    synthetic: z.literal(true),
    change: z.enum(['new', 'existing']),
    interactive: z.boolean(),
    major: z.boolean(),
    mockup: z
      .string()
      .regex(
        /^https:\/\/github\.com\/bidulelabs\/athlete-panel\/(?:issues|pull)\/[1-9]\d*(?:#(?:issuecomment-|discussion_r|pullrequestreview-)\d+)?$/,
      )
      .optional(),
    before: scene.optional(),
    after: scene,
    interaction: scene.optional(),
    empty: scene.optional(),
  })
  .strict()
  .superRefine((entry, context) => {
    if (entry.major && !entry.mockup)
      context.addIssue({
        code: 'custom',
        message: 'Link the prior mockup review for a major UI feature.',
      });
    if (entry.interactive && (!entry.interaction || !entry.empty))
      context.addIssue({
        code: 'custom',
        message: 'Interactive features need both interaction and empty scenes.',
      });
    if (entry.change === 'existing' && !entry.before)
      context.addIssue({ code: 'custom', message: 'Include a before scene for existing UI.' });
  });
type Scenes = z.infer<typeof reviewSchema>;
export type Review = Scenes & {
  'before-interaction'?: Scenes['interaction'];
  'before-empty'?: Scenes['empty'];
  skipEmpty?: boolean;
};

// A scene object describes the old controls. "same" replays the head recipe on the base.
const comparison = z.union([z.literal('same'), z.literal('new'), scene]);
const comparisons = z
  .object({
    interaction: comparison.optional(),
    empty: z.union([comparison, z.literal('unchanged')]).optional(),
  })
  .strict();

export function reviewPlan(review: Scenes, input?: unknown): Review {
  const prior = comparisons.parse(input ?? {});
  for (const key of ['interaction', 'empty'] as const) {
    if (!!review[key] !== !!prior[key])
      throw new Error(
        `Declare ${key} in both ui-review.json and ${comparisonsFile}, or omit it from both.`,
      );
  }
  return {
    ...review,
    'before-interaction':
      prior.interaction === 'same'
        ? review.interaction
        : typeof prior.interaction === 'object'
          ? prior.interaction
          : undefined,
    'before-empty':
      prior.empty === 'same'
        ? review.empty
        : typeof prior.empty === 'object'
          ? prior.empty
          : undefined,
    skipEmpty: prior.empty === 'unchanged',
  };
}

export const screenshot = (state: State, device: Device, theme: string) =>
  `${state}-${device}-${theme}.png`;
