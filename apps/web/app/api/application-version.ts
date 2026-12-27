import { applicationVersionSchema } from '../../../../packages/contracts/src';

// Inlined into the server bundle by next.config.ts.
declare const ATHLETE_PANEL_WEB_BUILD: string;

export function runningApplicationVersion() {
  return applicationVersionSchema.parse(JSON.parse(ATHLETE_PANEL_WEB_BUILD));
}
