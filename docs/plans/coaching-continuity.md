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

## Decision memory

The receipt test now checks the ten-decision sharing limit separately from the fields introduced on the two earlier branches. The desktop and phone cases passed after rebuilding.

The second review verified the programming and permission requirements separately. Tests cover blank and oversized fields, modified pending and applied decisions, and the public demo refusal before the visibility handler runs. The access summary, selection colors and feedback tests now live with the features they cover earlier in the stack. Generation, check (2,171 unit tests), build, 719 PostgreSQL integration tests and 26 desktop and phone cases passed, including visibility changes in both themes.

The 15 December review verified that changing decision visibility invalidates a prior review, a fresh review allows application, and an undone decision refuses visibility edits. Generation, check (2,162 unit tests), build, 713 PostgreSQL tests and 24 focused desktop and phone cases passed. The browser cases covered both themes. On disposable copies of the #369 and #370 browser databases, `pnpm db:migrate` created the empty decision table and refreshed the installed plugin composition. The startup schema check passed and the synthetic athlete records matched their pre-upgrade contents.

The CI follow-up brought the expiry, Settings and profile test fixes forward from the earlier branches. The combined proposal snapshot supports both the decision history digest and a scoped injury timeline. Generation, the production build, 711 PostgreSQL tests and 34 targeted desktop and phone cases passed. One local process cancellation test reported a permission error during concurrent checks. All 20 setup tests passed in isolation and the full check passed on rerun with 2,159 unit tests and 148 documents.

Independent synthetic prompts tested four cases. The assistant deferred a previous climb progression after an interruption, omitted memory for an unchanged move, excluded a consultation note from the summary, and declined to infer hidden history under Plan. The conversational recap instruction was clarified to distinguish it from the optional saved decision. Server checks cover structure, length and integrity. Free-text sensitivity still requires review.

Final local verification passed generation and Claude sync, pnpm check (2,159 unit tests), 710 PostgreSQL cases, the production build and 16 browser checks on desktop and phone. The new combined review test first used a browser response as an API response, selected a checkbox by position and assumed a fixed change count. It now waits for the labeled acknowledgement and the enabled application action. All four combinations of device and theme verified the separate deletion confirmation, visible decision, hiding, subsequent assistant read and link to the original proposal. Inspection of the light mobile preview prompted a contrast correction and a shorter standard summary. The final unit run also checked feedback through both Garmin and Apple Health links. Documentation and local links passed across 148 files after the decision record was added.

Migration 006 was exercised on synthetic storage only. These are targeted browser runs, not an exhaustive browser or assistive technology audit. No private deployment or merge was performed.
