# Owner password setup and changes

On 2026-12-27 the owner requested password creation during onboarding for new instances and password changes from Settings. The [session specification](../features/owner-sessions.md) describes the result. [ADR 073](../decisions/073-owner-password.md) records the implementation choices for review.

## Local verification

All checks used synthetic data. The local checkout and an isolated snapshot of its base at `09be81e4` used separate databases.

- The [local rehearsal](../../scripts/rehearse-local.py) passed. It covered a cancelled terminal prompt, resumed installation, setup code exchange, replay refusal, sign-in, saving a workout, restart and a forward upgrade. A separate recovery check confirmed that replacing a pending code from the console allows ordinary sign-in.
- All 29 [hosted controller tests](../../tests/security/test_hosted.py) passed, including issuing a code only for an unconfigured supported image and preserving older image bootstrap.
- The full integration run passed 1,372 tests across 71 files. The [restricted-role password suite](../../tests/integration/password-upgrade.test.ts) passed all nine cases, including concurrency, transaction rollback, expiry, maintenance and stale sessions. The synthetic password benchmark measured 179–186 ms per verification, 186 ms for two concurrent checks and 212 MiB peak process RSS on this machine.
- The production build and repository checks passed, including 3,109 unit tests. A process shutdown test initially reported `kill EPERM` on macOS and passed in isolation and on the complete rerun.
- All 16 selected private and four demo browser cases passed across desktop and phone. They covered [password creation and changes](../../tests/e2e/owner-password.spec.ts), sign-in, other devices, demo restrictions and creating, editing, logging and reopening a workout in both themes.
- Reviewed 32 local screenshots for the setup, Settings and welcome forms across both devices and themes. The standard screenshot helper expects the Calendar heading to be accessible immediately after login. The welcome dialog hides it, so Playwright waited for the preference fields for those captures. Local gallery validation passed.

Local verification did not include a public server deployment, live owner data access or a hosted container installation.

## PR review

- The [role refresh test](../../tests/integration/database-access.test.ts) reproduced public execution after permissions were reset. It passed after provisioning restored the restrictions. A separate PostgreSQL 17 dump and restore without privileges retained migrations 004 and 007 and gave public execution on both functions. Running the normal migration command with a dedicated runtime role removed both public grants and restored both runtime grants.
- The production build passed. All 18 selected private desktop and phone cases, two offline iPhone cases and four demo cases passed. The [password test](../../tests/e2e/owner-password.spec.ts) holds a second tab’s calendar response while the owner changes the password and checks that the browser stays signed in. The [workspace tests](../../tests/e2e/workspace.spec.ts) cover cookie renewal, the fallback without Web Locks and refusal to renew a demo cookie.
