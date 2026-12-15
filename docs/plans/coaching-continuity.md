# Adaptive coaching implementation record

See the [feature specification](../features/adaptive-coaching.md). Verification uses synthetic data. No private deployment.

## Access, injuries and feedback

Full CI caught an outdated receipt assertion after the shorter summary moved to this branch. The approval test now checks the visible paragraph for shared health, injuries, progress and feedback. The desktop and phone cases passed against a fresh build.

The second review added coverage for correction rights on reopening, the 200-report limit, time zone boundaries on pairing and direct grants, logging-only permissions, private notes and feedback filters. This branch now includes the Garmin and Apple Health feedback checks and the shorter approval summary. Generation, check (2,166 unit tests), build, 710 PostgreSQL integration tests and 18 focused desktop and phone cases passed, including both themes.

The 15 December review covered private notes on injury creation, equal-date corrections, client validation, dependency versions and the composition refresh. Two open editors exercised both choices when a skip would clear newly saved feedback. Generation, check (2,158 unit tests), build, 707 integration tests on isolated PostgreSQL 17 and 16 focused desktop and phone cases passed. The browser cases also exercised progress draft navigation, feedback comparisons and manual logging in both themes.

Review follow-up covered injury timelines filtered by a grant, navigation away from an edited update and simultaneous edits to workout feedback. The first local integration database had already recorded migration 006 from the later branch. A fresh synthetic database for this branch passed all 706 integration tests. Generation, build, 2,156 unit tests and 16 desktop and phone cases passed, including both themes for the new interactions.

The full CI browser suite exposed an expiry assertion that assumed the timestamp came before the planning period. The test now checks the expiry label independently and compares its timestamp with Access details. All eight date and time cases passed locally on desktop and phone after regeneration and a production build.

The independent skill exercise used four synthetic conversations on 14 December 2026. The assistant offered easy flat trail running with a question about recent duration, refused a correction starting outside the authorized window, asked which of two knee entries was the duplicate, and declined to record discomfort or an injury under Plan. The exercise exposed a missing routing hint. The planning skill now names the injury and feedback workflows. This is a sample of model behavior, separate from API enforcement.

Generation, Claude adapter sync, build and check passed (2,156 unit tests, 147 documents). PostgreSQL passed 705 tests. The deletion test also passed after adding an assertion on preserved workout feedback. The first browser run passed 42 of 56 cases. Sorting selected race IDs, omitting unchecked race options and explicitly choosing broader access for unplanned creation or a plan move fixed the 14 remaining cases. All 14 passed on rerun along with four new injury and feedback cases on desktop and phone in both themes. The suite uses synthetic local instances.
