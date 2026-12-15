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

## Coaching preferences and performed exercises

The approval receipt test also checks that the visible summary names recorded loads, repetitions and preferences. Desktop and phone passed on a new build.

The second review verified sets without loads, older completions without results, logging-only grants and the Customized label on connections without strength history access. The selected preference now uses the same accent as the access profile. Generation, check (2,169 unit tests), build, 713 PostgreSQL integration tests and 22 desktop and phone cases passed, including preference edits in both themes.

The 15 December review added tab-switch recovery coverage, checked titles for coaching, nutrition, timezone and combined changes, and documented the required composition refresh. Generation, check (2,160 unit tests), build, 709 isolated PostgreSQL cases and 16 desktop and phone tests passed. The preference tests covered both themes and reloaded a concurrent profile change before saving another choice.

The stale-preference regression simulates a concurrent change, preserves the unsaved choice on refresh, explicitly loads the new baseline and saves a fresh edit. Generation, build, 2,157 unit tests, four coaching integration cases and eight targeted desktop and phone cases passed after the change.

The CI follow-up covers the Coaching link, tab order and onboarding directory. Profile edits and cleanup send only the fields they change, keeping saved coaching preferences separate. The preference test restores the previous ambition. All 26 targeted desktop and phone cases passed locally, along with generation, build and 2,157 unit tests.

An independent skill pass tried four new synthetic cases. A temporary easy week retained the stored ambitious preference. Explicitly remembering accessory variety produced only a variety patch at revision 4. With 8, unknown and 7 reps at 16 kg the assistant reported two known sets and no invented total. With only 3 × 9 at 18 kg prescribed, it asked what was actually performed. Conflicting first-stage instructions on saving ambition were removed.

Generation, pnpm check (2,157 unit tests), build and ten desktop and phone cases passed. The first integration run started with stale generated plugin metadata. Regenerating first and rerunning the whole suite passed 707 PostgreSQL tests, including paged actuals and preference round trips. Documentation links passed after the guide update.
