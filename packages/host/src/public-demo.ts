// Public synthetic fixture, also submitted by the demo sign-in form.
export const PUBLIC_DEMO_PASSWORD = 'AthletePanel-public-demo-entry';
export function isPublicDemo() {
  return process.env.ATHLETE_PANEL_PUBLIC_DEMO === 'true';
}
