# Race recording data implementation

## Scope

Part 1 of [issue #453](https://github.com/bidulelabs/athlete-panel/issues/453) delivers the [recording contract](../features/race-recording-data.md), scoped reads, private storage and owner-approved imports. Review the [proposed storage decision](../decisions/060-race-recording-data.md) alongside the new migration. Charts and interval workflows remain open.

## Local verification

Used isolated synthetic PostgreSQL databases, a production web build, the standalone agent and simulated provider files. No live Garmin request, private data or deployment was involved.

- Applied migration 009 to dedicated test databases and built the production web, standalone CLI and worker with `pnpm build`.
- `pnpm check` passed including strict types, plugin boundaries, generated contracts, skill adapters, 2,561 unit tests and documentation checks. ESLint reported 548 warnings and zero errors.
- The initial browser run exposed a stale Full coaching export expectation on both screen sizes. After updating it and adding the GPS-free FIT workflow, all 50 desktop and phone cases passed across Agent Workspace connection, race history and race matching. Both themes, keyboard selection, failed read and retry, receipt text, sensor opt-out and owner application were covered.
- Inspected synthetic mobile and desktop screenshots for the Full coaching controls and the FIT summary. The latter shows six samples and a recorded 90-second pause without a map button.
- `pnpm test:integration` passed all 1,037 tests, including private payload round-trip, exact Garmin track matching, undo, failed replacement, missing sensor access, expiration, revocation and an overnight recording extending beyond the approved dates.

## Release

Follow the [coordinated upgrade](../development.md#race-recording-upgrade) before using new approvals or saving measurements. Review the retained data limits in the [feature specification](../features/race-recording-data.md#contracts-and-constraints).
