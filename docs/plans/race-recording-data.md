# Race recording data implementation

## Scope

Part 1 of [issue #453](https://github.com/bidulelabs/athlete-panel/issues/453) delivers the [recording contract](../features/race-recording-data.md), scoped reads, private storage and owner-approved imports. Review the [proposed storage decision](../decisions/060-race-recording-data.md) alongside the new migration. Part 2 covers the Analysis tab, interval calculations and reviewed lesson evidence.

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

## Part 2 local Analysis prototype

The [interactive tab](../features/race-recording-data.md#analysis-tab) uses the Part 1 store. Its chart request requires an owner session. No new agent permission, migration or provider download is involved. The prototype covered a single recording. The review branch below adds selection links, comparison and lesson proposals.

- Built the web app and worker. The project checks passed with 2,566 unit tests and non-blocking lint warnings. The full integration suite passed 1,037 tests. The [race matching integration test](../../tests/integration/race-matching.test.ts) distinguishes projected chart data from agent coverage.
- The [indoor FIT browser workflow](../../tests/e2e/race-matching.spec.ts) passed on desktop and phone in both themes. A synthetic trail with 1,402 samples exercised pointer, touch, keyboard, replay, zoom, chart selection and jumps to a 90-second pause and a separate 92-second gap. No external tile request ran with map layers off.
- Inspected synthetic captures in both themes. A steady GPX revealed over-amplified rounding noise. The [scale regression test](../../tests/unit/trace-projection.test.ts) checks a minimum 30-second pace range. A summary outside the loaded calendar now uses the same recorded distance, time and ascent as Overview. Verified history navigation and the empty recording state. Live provider and opt-in external map calls were excluded from the local rehearsal.

## Part 2 review branch

Based on the FIT relink and short-track fixes from PR #490. The owner and scoped interval reads share [one implementation](../../plugins/race-analysis/interval-stats.ts). Interval and sensor average permissions are explicit, with no change to existing grants. The accepted lesson includes a validated recording reference. No new database migration or provider integration was needed.

- `pnpm check` passed with 2,575 unit tests, non-blocking lint warnings and 205 documentation files checked. All 1,042 integration tests passed on the isolated database. After tightening final-stop handling, the 62 focused unit and integration cases passed again.
- The production build passed. All 18 targeted desktop and phone browser cases passed across connection approval and race matching, including standalone interval requests, owner selection links, upload, read retry, comparison and chart controls.
- Rechecked interval links and drag comparisons on synthetic recordings at 390 and 1,440 px in both themes. Replaying a link with an incorrect revision shows the stale selection warning. The browser recorded no external requests with tiles disabled.
- The [domain tests](../../tests/unit/race-intervals.test.ts) exercise stationary boundaries, partial edges, 100,000 points and time-weighted readings. The [integration tests](../../tests/integration/race-matching.test.ts) check access, expiry, replacement, lesson approval and undo.

## Part 2 review fixes

Six tests reproduced the GPS, vertical speed, sensor threshold and disabled-plugin findings. All 45 focused unit and integration cases passed after the fixes. The synthetic watch recording kept all 400 m, four metres of ascent and 90 seconds of heart rate coverage when a single GPS position was missing. The [proposal test](../../tests/unit/proposal-race-result.test.ts) checks that the interval and revision remain readable with Race analysis disabled.

The [road race test](../../tests/e2e/race-type.spec.ts) now checks the past race tab order and opens Analysis on a race without a recording. The [FIT workflow](../../tests/e2e/race-matching.spec.ts) distinguishes a 90-second timer stop from a 90-second gap with a running timer. It also checks the warning for a blank interval endpoint. The upgrade instructions cover the composition refresh even on an installation that already ran Activity Records migration 009.

## Part 3 standalone interval coaching

PR #493 already supplied the scoped interval read, recording references and reviewed lesson command. The first run with the standalone agent exposed a misleading approval. Adding a lesson to a race without a review asked the owner to confirm official facts and create a result. The dialog now identifies the new lesson and the review it affects. Changing or clearing an official field still requires full result confirmation. The proposal and saved review both highlight the supporting interval.

- The [standalone workflow](../../tests/e2e/race-interval-coaching.spec.ts) used a synthetic 15 km FIT and a single selected race. The agent received no heart rate or cadence. The owner could inspect the exact 12–15 km interval with heart rate before approval and reopen it afterward. The [worked comparison](../ai-agents.md#compare-recorded-intervals) accounts for 60 more seconds moving and a 90-second timer stop. A separate 90-second gap remains unexplained.
- Replacing the recording after acknowledgement blocked application. The owner rejected the pending suggestion and saw a warning on the saved link. Undo removed the new review and left the replacement recording in place. [Integration cases](../../tests/integration/race-matching.test.ts) verified that a later owner edit blocks undo, a known recording stamp cannot substitute for interval permission and evidence must be within the recording.
- The production build and `pnpm check` passed with 2,583 unit tests and non-blocking lint warnings. All 1,046 integration tests passed on an isolated synthetic database. All 52 targeted browser checks passed, including desktop planning and phone logging in both themes. Rechecked the four standalone cases after adding approval, receipt and Connected agents assertions. Inspected proposal and saved lesson captures on both screen sizes in both themes.

The [planning skill](../../.agents/skills/athlete-panel-training-planning/SKILL.md) and its generated instructions now describe the comparison and approval flow. This work adds no permission, public contract or migration. Verification used the built CLI and web app with synthetic data. No live provider, language model or deployment was involved.

## Release

Follow the [coordinated upgrade](../development.md#race-recording-upgrade) before using new approvals or saving measurements. Review the retained data limits in the [feature specification](../features/race-recording-data.md#contracts-and-constraints).
