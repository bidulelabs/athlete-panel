# Agent roles and discovery execution record

[Technical plan](agent-roles-and-updates.md) · [Verification](../development.md#verification)

## Phase 0 — retire the permission editor

The unshipped editor was absent from the local v0.21.2 tag and all local commit history. The [withdrawn proposal](../decisions/permission-updates.md) and its historical verification remain available. The editor, write API, review token and additions catalog are removed together. Existing grants and renewal keep their approved limits. No migration or operator action.

Local checks use isolated PostgreSQL 17 databases, synthetic climbs and separate loopback builds. The standalone client checked sensor exclusions on desktop and phone before removal. A restricted connection must still read heart rate and deny GPS after reuse.

- The production build passed. Before and after removal, all 137 focused integration checks passed for recordings, Apple Health, connection renewal and history. Five [fixed examples](../../tests/fixtures/legacy-agent-grants.ts) preserve older scope formats independently of preset defaults.
- All 42 selected desktop and phone browser cases passed across connection, recording, calendar, planning and logging workflows. The CLI reused a saved approval and a second request for excluded GPS failed. Both reviewers inspected all eight [connected agent views](https://github.com/bidulelabs/athlete-panel/blob/bfdf1bfae72e1fcd4d6bb7d9610c6be9cce024e9/docs/images/agent-connection-review/ui-review.json) in both themes. The fixture uses two synthetic coaches with GPS, readings and notes disabled for Uphill training coach. The gallery passed on isolated local snapshots.
- An early full integration run overlapped deletion of the editor test file. Its file list was stale. Verification was repeated against a fixed snapshot. A process cleanup test also reported a transient permission error. All 20 setup tests passed in isolation.
- The orchestrator approved Phase 0. The clean snapshot passed 1,522 integration tests. The repository check passed 3,251 unit tests and checked 280 documentation files.

## Phase 1 — shared operations

The [catalog](../../packages/contracts/src/agent-operations.ts) covers 23 JSON operations. Both generators use the same schema projection. The reference schema values match Phase 0. The operation tests independently enumerate the required commands, capabilities and sole proposal. [Specialized transports](../features/agent-training.md#agent-operation-catalog) remain explicit.

- The standalone client passed 14 desktop and phone browser cases. An integration check caught a revoked credential returning a body validation error on file lookup. Authentication now precedes parsing, with exactly one demo charge and service-level revalidation.
- The fix passed all 184 tests across ten integration suites, a fresh build and all 14 browser cases. The repository check passed 3,255 unit tests. The four inventory tests also passed directly, including classification of 47 nested actions. The capability metadata lists possible sensitive outputs. The domain services decide which fields each request can read.
- The orchestrator approved Phase 1. Owner-only route tests also cover the exact renewal operation ID.

## Phase 2 — role reader and authorization

The [stored scope](../../packages/contracts/src/agent-roles.ts) uses the existing JSON column. [Migration 010](../../plugins/agent-bridge/migrations/010-role-access.sql) adds owner decisions and short-lived proposal bindings in Agent Bridge. It leaves applied migrations and prior grants unchanged. The reader precedes enrollment. Tests install synthetic scopes directly. Neither the backup reader nor the host interprets role permissions. The restore process still revokes grants.

The [authorization tests](../../tests/integration/agent-roles.test.ts) exercise compatibility, credential reuse, role denials, stale reviews and local midnight. A single-recording test exercises discovery, ID selection, samples and a second denied recording. The orchestrator flagged that case and the need to keep ordinary workout reviews valid across midnight. The tests now distinguish a rolling day from a new approval.

The production build and all 656 focused integration tests passed across 27 suites. All 15 race import tests passed after adding an equivalent-approval replacement scenario. The registry, contracts, adapters, boundaries, both TypeScript checks and 3,261 unit tests passed. The ADR status line was corrected and the documentation check passed for 281 files.

The orchestrator approved Phase 2. All 14 compatibility browser cases and the clean repository check passed. The clean full run revealed two history tests that relied on the local encryption fixture. With an explicit synthetic key the isolated role tests passed and the full run passed all 1,535 integration tests.

## Phase 3 — verified updates

The [launcher rehearsal](../../tests/unit/agent-launcher.test.ts) builds A, B and C in an isolated checkout with temporary publisher keys. Changing a skill and adding a JSON operation in B preserved the executable digest. C changed the protocol and rotated the key. Two origins, simultaneous launches, changed access, damaged files, missing and invalid signatures, redirects, rollback pins and interrupted writes are covered.

The controller keeps matching signed metadata in the release controls and passes it to the web process as read-only configuration. This preserves existing mount checks on adopted Compose deployments. A local production server served a signed manifest. The same credential supported discovery, version reporting and disconnect. No release was published and no private instance was changed.

Review caught partial success responses, retries of an interrupted release draft and an ambiguous guide. The client now reports a truncated success response with the request ID, the draft persists the signed sequence first, and the managed guide keeps the pinned launcher. The production build and repository check passed, including 3,263 unit tests and 282 documentation files. Of 191 Python checks, 189 passed and two were skipped.

The orchestrator approved Phase 3 after the signed local client rehearsal and all 14 desktop and phone browser cases passed.

## Phase 4 — approval and legacy renewal

The [owner flow](../../plugins/agent-bridge/connection-access.tsx) previews one of three roles on the server. [Confirmation](../../plugins/agent-bridge/role-approval.ts) binds the pairing, terms, limits and expiry. A private legacy switch keeps the existing credential, uses the renewal lock and records the explicit decision. Ordinary renewal leaves the scope alone. Logging-only grants can expire but cannot be renewed or converted.

Review found the missing injury date picker, a misleading renewal message and different limits for racing history and matching. All three are addressed. The revised tests preserve older restrictions in isolated test fixtures, including separate race and sensor choices. A moved workout now uses an eligible planning date and an actual completion dated today.

- The production build and repository check passed with 3,263 unit tests and 282 documentation files. All 663 integration tests across the 27 focused suites passed. These include stale renewals, duplicates, cancellation, revocation and the demo cap and session boundaries.
- The wider desktop selection initially passed 26 of 34 cases. The failures were stale copy, a changing checkbox list and historical fixture assumptions. All eight passed on rerun with three additional Garmin checks.
- Both themes were reviewed on desktop and phone using isolated synthetic instances. The local visual checker accepted 32 screenshots of approval, access boundaries, Analyse and legacy renewal. Only recipes belong in the repository.

The orchestrator approved Phase 4 after all 58 desktop and phone cases passed and the refreshed gallery passed visual review in both themes.

## Phase 5 — acceptance, cleanup and release checks

The [synthetic climb](../../tests/integration/apple-health.test.ts) used one Full coaching credential for two pages of time-aligned readings and GPS. The measured drift was 4.29%. The separate profile proposal used the planning digest. Zones stayed unchanged until owner review and application. The same credential submitted a strength log that remained pending. A second grant excluding the climb was denied both initial access and cursor reuse. No threshold is applied automatically.

Removed instructions for per-permission checkboxes and new logging-only connections. The [role rules](../features/adaptive-coaching.md#intended-behavior), [athlete instructions](../ai-agents.md#propose-training-changes), [upgrade and rollback procedure](../development.md#agent-roles-upgrade) and [repository instructions](../../AGENTS.md) now cover the new flow. Retain the following dependencies.

- Keep old readers, explicit access projections, restricted log handling and migrations for active connections, pending reviews and restores. The demo, preview and benchmark scripts still call the direct grant service. They do not enroll a new role.
- Keep the matching standalone download for existing agents and unsigned installations. A managed agent installs the independent launcher once, then checks the installed instance. Keep the compatibility paths until supported clients and restored instances no longer need them.

### Local evidence

- The repository check passed with 3,263 unit tests, 282 documentation files and six generated skill adapters checked. All 1,542 integration tests across 79 suites passed in an isolated checkout with an explicit synthetic key.
- The production build passed. All 42 final desktop and phone cases passed, including planning and workout review in both themes. The updated setup guide, signed manifest, discovery, source information and disconnect were checked on a loopback production server with disposable keys.
- Local backup and restore checks used PostgreSQL 17. Restored a pre-role snapshot with one legacy grant and a mixed snapshot with 246 grants into separate databases. Verified identical IDs and scopes before and after the normal migrator and decoded every restored scope through the compatibility reader.
- The signed A/B/C launcher tests and Python release and hosting checks passed locally. The Python suite reported 189 passed and two skipped.
- Packaged the actual signed loopback manifest with a synthetic image identity. With a local file copy standing in for Docker, the installer retained the exact signed bytes and inventory digest on initial setup and again when recovering from stored release controls.

The orchestrator approved Phase 5 and closed the local review for Phases 0 through 5. Production release checks remain separate.

### Docker rehearsal on 28 December 2026

After the daemon became available, verification ran on Linux ARM64 containers with synthetic data, loopback HTTPS, a disposable registry and temporary signing keys. The first install exposed an ARM64 index that omitted the default variant while the saved configuration and Docker inspection both reported v8. The [identity reader](../../scripts/image_identity.py) now recognizes those two descriptor forms. The original export passed after the change. Regression tests also reject ambiguous platforms, incompatible variants and mismatched digests.

- The [hosted registry rehearsal](../../scripts/rehearse-hosted.py) tested a source-free bundle, a verified backup and an isolated restore before upgrading. An attempted plugin removal stopped before maintenance. The upgrade resumed after interruptions following a migration commit, during proxy activation and at the scheduled backup. The old application refused the newer schema. Exact-image recovery retained the previous database and verified login, a new save and another backup. An empty replacement cluster recovered the application, the owner extension and encrypted data. It accepted HTTPS login and produced a verified backup. The disposable project cleanup completed.
- A separate signed run used the actual built files and three local deployment archives. Paired Full coaching on A. Publishing B alone left A active. Installing B exposed a synthetic weekly review command and updated help and skill text over HTTPS. The executable digest, credential, approved access and expiry stayed identical. The discovery revision changed with the command list. Installing C rotated the signing key and activated the new protocol client once without another pairing.
- Recovery from C to the matching A backup served the original signed manifest. The launcher rejected the older release until explicitly pinned and retained C as its highest trusted release. The restored grant was revoked and the server rejected the credential with `401 invalid_grant`. The temporary test script initially expected unchanged discovery revisions and usable restored credentials. The [discovery contract](../../plugins/agent-bridge/discovery.ts) and [restore procedure](../../scripts/restore.ts) require different results. The corrected checks compared access and expiry separately and verified the revoked grant. A second recovery exercised fresh owner authorization. On the return to C, the pin blocked the new release until removed. The new credential then ran the updated command and was disconnected at the end.
- The repository check passed again, including 3,263 unit tests. Of 192 Python tests, 190 passed on macOS and the two Linux-only tests passed in a disposable Debian container. The 12 image identity tests passed on both systems.

The orchestrator approved the Docker checks for Phase 5. All six phases passed local review. The test containers, volumes, temporary registry and test image tags were removed.

### Before publishing

Configure the [protected publisher key](../development.md#signed-agent-publication) and run the release gates for the target image. These local runs do not establish production DNS, certificate renewal or physical off-server storage. No real release, production credentials, GitHub environment or private server were changed.
