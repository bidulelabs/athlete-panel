import { z } from 'zod';

export const reviewPath = /^docs\/images\/([a-z0-9][a-z0-9-]*)\/ui-review\.json$/;
export const viewports = {
  desktop: { width: 1440, height: 1000 },
  mobile: { width: 390, height: 844 },
};
export const themes = ['light', 'dark'] as const;
export type Device = keyof typeof viewports;
export const devices = Object.keys(viewports) as Device[];
export const states = ['before', 'after', 'interaction', 'empty'] as const;
export type State = (typeof states)[number];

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
export type Review = z.infer<typeof reviewSchema>;
export const screenshot = (state: State, device: Device, theme: string) =>
  `${state}-${device}-${theme}.png`;
