import type { Transaction } from '../packages/host/src/db';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';
import { readRaceCourseSummary } from '../plugins/race-analysis/public/server';

export const readRaceCourseIfEnabled = async (raceId: string, tx: Transaction) =>
  isDeployedPluginEnabled('race-analysis') ? readRaceCourseSummary(raceId, tx) : null;
