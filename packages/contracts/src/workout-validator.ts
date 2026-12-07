import type { Workout } from './domain';

/** Accepts an editor draft as well as a saved prescription. Paths use zero-based array indices. */
export type WorkoutPrescription = Pick<
  Workout,
  'kind' | 'sport' | 'sportSubgroup' | 'title' | 'notes' | 'steps' | 'exercises'
>;
export type WorkoutIssue = {
  path: string;
  message: string;
  fix?: 'change-to-time';
  link?: { href: string; label: string };
};
export interface WorkoutValidator {
  readyLabel: string;
  blockedLabel: string;
  applies: (draft: WorkoutPrescription) => boolean;
  issues: (draft: WorkoutPrescription, ftp: number | null | undefined) => WorkoutIssue[];
}
