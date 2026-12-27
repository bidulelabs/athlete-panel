import { readFueling } from './fueling-read';
import { readRecordingCoverage, readOwnerTraces } from './recording-coverage';
import { inspectPastRaces, savePastRace, sourceActivity } from './past-races';
import { operationContracts } from '@athlete-panel/contracts';
import { readRaceComparison, comparisonOptions } from './race-comparison';
import { readRaceHistory } from './race-history';
import { ownerMatches, saveMatches, readRecordedAsset } from './race-links';
import { readSnapshot } from '../../packages/host/src/db';
import { raceSelectionSchema, raceFileLimit } from '@athlete-panel/contracts';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { assert } from '../../packages/host/src/errors';
import {
  analysis,
  courseWaypoints,
  upload,
  settings,
  updateReference,
  removeReference,
  startReview,
} from './service';
import { copyFromRace, readPastEffortsToCopy, undoCopyFromRace } from './copy-past-efforts';
import { pacing, saveRaceWeather, savePacingSettings, weatherOverview } from './pacing-service';
import { powerReview } from './power-review-service';

const ownerOperation =
  (handler: (body: unknown) => Promise<unknown>): ServerPlugin['operations'][string] =>
  async (body, context) => {
    assert(
      context.actor === 'owner',
      'owner_required',
      'Course analysis requires the owner session.',
      403,
    );
    return handler(body);
  };
export default {
  operations: {
    'fueling-review': ownerOperation((body) => readSnapshot((tx) => readFueling(tx, body, null))),
    'recording-traces': ownerOperation((body) => readSnapshot((tx) => readOwnerTraces(tx, body))),
    'race-recording': ownerOperation((body) =>
      readSnapshot((tx) => readRecordingCoverage(tx, body, null)),
    ),
    'past-races': ownerOperation((body) => readSnapshot((tx) => inspectPastRaces(tx, body))),
    'past-race-activity': ownerOperation((body) =>
      readSnapshot((tx) =>
        sourceActivity(
          tx,
          operationContracts['race-analysis']['past-race-activity'].input.parse(body).id,
        ),
      ),
    ),
    'create-past-race': ownerOperation(savePastRace),
    'race-comparison': ownerOperation((body) =>
      readSnapshot((tx) => readRaceComparison(tx, body, null)),
    ),
    'race-comparison-options': ownerOperation((body) =>
      readSnapshot((tx) => comparisonOptions(tx, body, null)),
    ),
    'race-history': ownerOperation((body) => readSnapshot((tx) => readRaceHistory(tx, body))),
    'match-candidates': ownerOperation(ownerMatches),
    'save-matches': ownerOperation(saveMatches),
    'recorded-route': ownerOperation((body) =>
      readSnapshot((tx) => readRecordedAsset(raceSelectionSchema.parse(body).raceId, tx)),
    ),
    analysis: ownerOperation(analysis),
    'course-waypoints': ownerOperation(courseWaypoints),
    settings: ownerOperation(settings),
    'reference-update': ownerOperation(updateReference),
    'reference-remove': ownerOperation(removeReference),
    'review-start': ownerOperation(startReview),
    'past-efforts-to-copy': ownerOperation(readPastEffortsToCopy),
    'copy-from-race': ownerOperation(copyFromRace),
    'copy-from-race-undo': ownerOperation(undoCopyFromRace),
    pacing: ownerOperation(pacing),
    'pacing-settings': ownerOperation(savePacingSettings),
    'race-weather': ownerOperation(saveRaceWeather),
    'weather-overview': ownerOperation(weatherOverview),
    'power-review': ownerOperation(powerReview),
  },
  uploads: {
    recording: {
      maxBytes: raceFileLimit,
      handle: async (file, metadata, context) => {
        assert(context.actor === 'owner', 'owner_required', 'Owner session required.', 403);
        return saveMatches(metadata, file);
      },
    },
    track: {
      maxBytes: raceFileLimit,
      handle: async (file, metadata, context) => {
        assert(
          context.actor === 'owner',
          'owner_required',
          'Only the owner can upload race files.',
          403,
        );
        return upload(file, metadata);
      },
    },
  },
} satisfies ServerPlugin;
