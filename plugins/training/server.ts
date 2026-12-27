import { ownerMultisportLoad } from './multisport-read';
import { ownerOutcome } from './outcome-read';
import { ownerObjectives } from './objective-read';
import { ownerBenchmarks } from './benchmark-read';
import { strengthHistory } from './strength-history';
import { libraryOperations, libraryUpload, downloadFile } from './file-library';
import { mutate, undoChange } from './service';
import { changeDetails, olderChanges } from './history-read';
import { linkCandidates } from './calendar-read';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
export default {
  uploads: { file: libraryUpload },
  downloads: { file: downloadFile(false), thumbnail: downloadFile(true) },
  operations: {
    'multisport-load': ownerMultisportLoad,
    'training-outcome': ownerOutcome,
    objectives: ownerObjectives,
    benchmarks: ownerBenchmarks,
    ...libraryOperations,
    'strength-history': strengthHistory,
    mutate,
    undo: undoChange,
    'history-details': changeDetails,
    'history-page': olderChanges,
    'link-candidates': linkCandidates,
  },
} satisfies ServerPlugin;
