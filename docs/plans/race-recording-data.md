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

## PR review fixes

Five new tests reproduced both review findings before the fixes. Relinking the same activity detached the separate FIT, and stationary or 50 m GPS tracks caused valid timed samples to be rejected.

- Preserved the measurement binding on owner and agent refreshes. Tested a no-op, activity revision changes, a switch, undo and explicit unlinking. Both review screens identify when measurements will be detached.
- Applied the existing 100 m map threshold to the serialized FIT coordinates. Verified that timed measurements and pause evidence survive without creating a map.
- Made duplicate payload inserts safe on a digest conflict. Retained prior versions for undo and cache reuse under the existing storage limit.
- Passed 32 focused tests, the production build, `pnpm check` with 2,563 unit tests and all 1,040 integration tests using synthetic data.
- After correcting the route dropdown selector, all 16 race matching browser checks passed on desktop and phone in light and dark themes. Inspected the before and after text in the owner approval dialog for agent proposals.

## Follow-up review

Four new failures reproduced a stored route with a backward clock and a FIT containing only timed position or pause evidence. After the fixes all 37 focused tests passed. The stored-route test also checks that all six map points survive, the source remains unchanged and new uploads still reject this clock. Empty clocks remain invalid.

Enrichment eligibility uses at most two additional queries per owner batch. A two-race test distinguishes exact tracks, changed tracks and a cached original. The agent path skips those queries. The production build, `pnpm check` with 2,566 unit tests and all 16 race matching browser checks passed. The browser checks cover both a completed stop and a timer with no pause.

## Release

Follow the [coordinated upgrade](../development.md#race-recording-upgrade) before using new approvals or saving measurements. Review the retained data limits in the [feature specification](../features/race-recording-data.md#contracts-and-constraints).
