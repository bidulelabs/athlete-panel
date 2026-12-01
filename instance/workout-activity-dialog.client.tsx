'use client';

import type { ReactNode } from 'react';
import { ImportedActivityDetails } from '../plugins/activity-records/public/client';
import { WorkoutActivityDialogContext } from '../plugins/training/public/client';

export function WorkoutActivityDialogProvider({ children }: { children: ReactNode }) {
  return (
    <WorkoutActivityDialogContext.Provider value={ImportedActivityDetails}>
      {children}
    </WorkoutActivityDialogContext.Provider>
  );
}
