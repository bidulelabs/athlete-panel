// These review flows exercise a narrower phone than the general mobile project.
export const viewports = {
  desktop: { width: 1440, height: 1000 },
  mobile: { width: 390, height: 844 },
};
export const themes = ['light', 'dark'] as const;
export type Device = keyof typeof viewports;
