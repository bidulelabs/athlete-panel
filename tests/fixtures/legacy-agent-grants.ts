// Fixed copies of old authorization shapes. Never build these from current presets.
export const legacyAgentGrants = {
  unversioned: { from: '2026-10-01', to: '2026-10-31', includeNotes: false },
  planWithLogs: {
    version: 2,
    history: null,
    planning: {
      from: '2026-10-01',
      to: null,
      includeNotes: false,
      allowWorkoutLogs: true,
      allowStrengthLogs: true,
      allowEventCreation: true,
      allowPhaseChanges: true,
    },
  },
  selectedRecordings: {
    version: 2,
    history: {
      from: null,
      to: '2026-10-31',
      includeNotes: false,
      categories: ['activities'],
      weekStartsOn: 1,
      activityComparisons: {
        recordings: [
          { id: '00000000-0000-4000-8000-000000005350', sensors: ['heartRate'] },
          { id: '00000000-0000-4000-8000-000000005351', sensors: [] },
        ],
        sensors: ['heartRate'],
      },
    },
    planning: null,
  },
  loggingOnly: {
    version: 2,
    history: null,
    planning: {
      from: '2026-10-03',
      to: '2026-10-03',
      includeNotes: false,
      allowStrengthLogs: true,
      logOnly: 'workout.logStrengthLoads',
    },
  },
  demoSample: {
    version: 2,
    history: {
      from: '2026-09-19',
      to: '2026-10-31',
      categories: ['activities', 'health', 'training'],
      includeNotes: false,
      weekStartsOn: 1,
    },
    planning: {
      from: '2026-10-31',
      to: '2026-11-27',
      includeNotes: true,
      allowEventCreation: false,
      allowPhaseChanges: false,
    },
  },
};

// A development build of the roles PR could already have issued this approval.
export const previousRole = {
  version: 3,
  terms: 1,
  role: 'Full coaching',
  decisionId: '00000000-0000-4000-8000-000000000aaa',
  approvedOn: '2026-10-31',
  history: {
    from: null,
    to: '2026-10-31',
    weekStartsOn: 1,
    categories: ['activities', 'health', 'training', 'context'],
  },
  planning: { from: '2026-10-31', to: null, workoutDates: { from: null, to: null } },
  files: 'all',
  recordings: 'all',
};
