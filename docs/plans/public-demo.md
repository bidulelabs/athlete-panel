# Public demo implementation record

[Issue 202](https://github.com/bidulelabs/athlete-panel/issues/202) · [Feature specification](../features/public-demo.md) · [Setup and recovery](../demo-deployment.md)

## Visitor agent connections

On 2026-12-14 the owner asked to enable agent connections in the public demo and chose “Also allow visitors to apply or reject their own agent’s proposals” when asked about the shared calendar. [Decision](../decisions/043-demo-agent-access.md) · [Feature scope](../features/public-demo.md#agent-connections)

The web app and seed use existing storage. The new seed records the sample grant ID. The [browser checks](../../tests/e2e/workspace.spec.ts) exercise CLI pairing, both decisions, the read-only sample and disconnection. [Database checks](../../tests/integration/public-demo.test.ts) cover isolation, repeated requests, sign-out, training limits and reset.

Local verification on 2026-12-14 passed `pnpm check` (2,142 unit tests), all 704 integration tests, the production web and worker build, and 26 public demo and 52 private agent browser checks across desktop and phone Chromium. After tightening sign-out handling, the 37 relevant integration tests and 26 public browser checks passed again. All runs used synthetic data. No hosted deployment or reset was run.

## Original local verification

| Check | Result |
| --- | --- |
| Repository checks | `pnpm check` passed, including 1,222 unit tests and the local link check across 100 documentation files. The regression tests reject unrelated remote databases for reset and seed, check the six restricted operations against the real contract registry, and verify a blocked upload leaves the request body unread. |
| Database | `pnpm test:integration` passed all 449 tests on a temporary loopback PostgreSQL 17.7 cluster. Public enrollment returned 403 with the body unread and zero connection or request-budget rows. Private enrollment still created a request. The reset test migrated and seeded twice, removed a visitor edit and a schema with a dot in its name, invalidated the old session and signed in again. |
| Production build | `pnpm build` built the web and worker targets for the existing distribution. |
| Vercel packaging | `vercel@68.5.0 build --prod` on a clean local source copy with synthetic project settings produced the web-only Build Output API artifact with Node 22 functions. |
| Browser | Eight public-demo and ten flag-off private-instance checks passed across desktop and phone Chromium. The demo warned visitors to use made-up data and explained the blocked GPS upload. Private users uploaded and inspected a synthetic course in both themes. Light/dark workout creation, edits, completion and reload worked in both modes. The demo displayed a Garmin restriction notice. The visitor probe failed on simulated login HTTP 503 with health HTTP 200 and passed against the working calendar. |
| Release and security | The Python security suite ran 132 tests with two skips. Synthetic releases covered stable, beta and RC publication, draft resumption, publication retries, explicit manual prerelease deployment and a nightly reset of a manually selected prerelease. Synthetic provider responses also exercised failed builds and deployment identity checks. The public browser checks run once per desktop and mobile project alongside the sharded private browser suite. |

## Activation

The public workflow is opt-in. The live Neon reset duration, GitHub release handoff, Vercel promotion, DNS and public-domain smoke require an activated deployment. Scheduled resets resolve the deployed tag and SHA through the production alias. Operators recover by rerunning a supported published tag.

### Promotion follow-up for v0.8.0

The [release run](https://github.com/bidulelabs/athlete-panel/actions/runs/47303342997/job/144947317721) staged the build and refreshed Neon. The CLI promotion returned `404 User not found`. After dashboard promotion, Vercel showed commit `40c400a` on the public domain and the visitor smoke check passed.

The workflow fix uses the team and project IDs to promote the staged build and waits for the domain to serve its ID. Local checks passed (`pnpm check` with 1,237 unit tests, `pnpm build`, and the 141-test Python security suite with two skips). The release tests covered recovery from temporary lookup failures after a single promotion request, deadline expiry, and immediate failure on denied access or a wrong project. Removing each guard for unexpected HTTP 200, an unassigned domain during reset, or a malformed deployment ID made its regression test fail. A release run after merge is still needed to verify the API promotion with the Actions token.

### Default Cycling ZWO export, Smart trainer control and progressive cycling plan (2026-12-10)

- Activated `cycling-zwo-export` and `trainer-control` during public demo seeding (`scripts/seed-demo.ts`) while keeping `printable-training-week` disabled and preserving opt-in defaults for private installations and non-public local demo seeds.
- Added `host/plugins` to `restrictedDemoOperations` in `instance/public-demo.ts` and updated [ADR 032](../decisions/032-public-demo.md) so visitors cannot disable showcase plugins or queue deployment requests (`403 public_demo_restricted`). Threaded `publicDemo` from `apps/web/app/[...path]/page.tsx` into `PluginsPage` so switches and deployment-request buttons render disabled with a read-only demo notice instead of triggering 403 errors on click.
- Added `scripts/lib/demo-plan.ts` with a progressive three-week cycling plan (`Build a steady foundation`, general `cycling`, profile FTP `245 W`) whose 12 weekly cycling rides all pass ZWO export and Smart trainer timeline checks using ascending/descending `% FTP` ramps, steady `% FTP`, fixed watts, watt-range bands, repeats and step cues.
- Extended `scripts/lib/check-public-demo.ts` to verify **Trainer** navigation, absence of **Printable week**, and **Preview ride**, **Download ZWO** and **Ride on trainer** on **Easy miles**.
- Local verification: `pnpm check` (103 unit test files / 1,665 unit tests, strict TypeScript, ESLint, boundary checks, `pnpm docs:check` across 121 files), `pnpm build`, `pnpm test:integration` (36 suites / 539 tests on disposable PostgreSQL 17, including `tests/integration/public-demo.test.ts` verifying public reset/reseed plugin restoration and local opt-in parity), and all 14 public-demo Playwright checks (`desktop` and `mobile`, light and dark themes, plus visual inspection of read-only `/plugins` screenshots in desktop/mobile light/dark) passed. Live Vercel deployment on `athlete-panel.bidulelabs.com` remains pending the next release or manual prerelease dispatch.

### Review verification on 2026-12-11

After rebasing onto the security-header changes, `pnpm check` passed (1,801 unit tests) and the web and worker production builds succeeded. The isolated database test exercised repeated note creation and deletion, confirmed that deleted rows remained stored, and verified that exceeding the cap rolled back the new row. The login regression paused password verification while the owner hash changed and confirmed that no session was inserted. The desktop and phone Chromium checks covered light and dark workout logging and confirmed that an external link in a saved demo workout opened as plain text in the standalone reader. These checks used synthetic data on loopback.

## Changed files

- `.github/workflows/demo-deploy.yml`
- `.github/workflows/verify.yml`
- `README.md`
- `apps/web/app/api/agent/[operation]/route.ts`
- `apps/web/app/api/plugins/[id]/[operation]/route.ts`
- `apps/web/app/api/plugins/[id]/uploads/[operation]/route.ts`
- `apps/web/app/login/login-form.tsx`
- `apps/web/app/login/page.tsx`
- `apps/web/package.json`
- `apps/web/vercel.json`
- `docs/architecture.md`
- `docs/changelog.md`
- `docs/decisions/032-public-demo.md`
- `docs/demo-deployment.md`
- `docs/development.md`
- `docs/features/agent-training.md`
- `docs/features/public-demo.md`
- `docs/plans/public-demo.md`
- `instance/public-demo.ts`
- `package.json`
- `packages/host/src/auth.ts`
- `packages/host/src/public-demo.ts`
- `pnpm-lock.yaml`
- `scripts/check-docs.ts`
- `scripts/demo-release.py`
- `scripts/lib/check-public-demo.ts`
- `scripts/lib/demo-database.ts`
- `scripts/lib/demo-plan.ts`
- `scripts/release-ci.py`
- `scripts/reset-demo-db.ts`
- `scripts/seed-demo.ts`
- `scripts/smoke-public-demo.ts`
- `tests/e2e/workspace.spec.ts`
- `tests/integration/agent-boundaries.test.ts`
- `tests/integration/public-demo.test.ts`
- `tests/security/test_demo_release.py`
- `tests/security/test_deployment_recovery.py`
- `tests/unit/public-demo-route.test.ts`
- `tests/unit/public-demo.test.ts`
- `tests/unit/upload-route.test.ts`

Review verification used an isolated PostgreSQL database to check that the 501st login evicts only the oldest session and that reaching the shared login limit leaves existing sessions usable. The same run exercised ordinary writes and undo with deleted note bodies near the byte cap and verified transaction rollback. The demo and offline-calendar regression suites and TypeScript checks passed locally.

The follow-up PostgreSQL test fills the stored payloads to exactly 1,500,000 bytes. Deleting a note and undoing another note’s creation both succeed at the boundary. An update and an undo that would increase the retained bytes both roll back. The focused integration and unit tests, strict TypeScript and formatting checks passed after rebasing the workspace on main.

### Repeated runtime role provisioning (2026-12-13)

The [v0.12.0 reset](https://github.com/bidulelabs/athlete-panel/actions/runs/49062081652) failed during permission provisioning after migrations committed. The [regression test](../../tests/integration/database-access.test.ts) reproduced the second-pass `ALTER ROLE` denial on the original code. The fix checks existing role restrictions before refreshing login credentials and grants.

Two complete local reset, migration and seed cycles passed on PostgreSQL 17.12 with a non-superuser database owner. After each cycle, the restricted login read 34 synthetic training records and lacked owner update and migration deletion privileges. All 18 public demo browser checks passed against that login after the second cycle, including desktop and mobile workout logging in both themes. Repository checks passed with 2,107 unit tests, all 693 integration tests passed, and both production targets built. Live recovery still requires deploying a published release with the fix and verifying the next scheduled refresh.

### Linked demo workouts (2026-12-13)

The public seed now runs Training's automatic matcher after creating the plan and importing synthetic Garmin recordings. All seven reset weekdays passed in the [fixture tests](../../tests/unit/demo-seed.test.ts). Two consecutive local PostgreSQL 17 refreshes on Sunday produced four completed workouts and one partial workout linked this week. Friday's run stayed unlinked and Sunday's recovery spin remained planned.

Local verification passed with 2,114 unit tests, 693 integration tests, the production build and 22 desktop and mobile public demo browser checks. In both themes the partial workout appeared on one card and opened the correct recording. The non-public seed retained its unlogged plan. Live deployment requires a release containing the seed change.
