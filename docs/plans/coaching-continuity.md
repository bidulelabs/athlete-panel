# Adaptive coaching implementation record

See the [feature specification](../features/adaptive-coaching.md). Verification uses synthetic data. No private deployment.

## Access, injuries and feedback

The independent skill exercise used four synthetic conversations on 14 December 2026. The assistant offered easy flat trail running with a question about recent duration, refused a correction starting outside the authorized window, asked which of two knee entries was the duplicate, and declined to record discomfort or an injury under Plan. The exercise exposed a missing routing hint. The planning skill now names the injury and feedback workflows. This is a sample of model behavior, separate from API enforcement.

Generation, Claude adapter sync, build and check passed (2,156 unit tests, 147 documents). PostgreSQL passed 705 tests. The deletion test also passed after adding an assertion on preserved workout feedback. The first browser run passed 42 of 56 cases. Sorting selected race IDs, omitting unchecked race options and explicitly choosing broader access for unplanned creation or a plan move fixed the 14 remaining cases. All 14 passed on rerun along with four new injury and feedback cases on desktop and phone in both themes. The suite uses synthetic local instances.

## Coaching preferences and performed exercises

An independent skill pass tried four new synthetic cases. A temporary easy week retained the stored ambitious preference. Explicitly remembering accessory variety produced only a variety patch at revision 4. With 8, unknown and 7 reps at 16 kg the assistant reported two known sets and no invented total. With only 3 × 9 at 18 kg prescribed, it asked what was actually performed. Conflicting first-stage instructions on saving ambition were removed.

Generation, pnpm check (2,157 unit tests), build and ten desktop and phone cases passed. The first integration run started with stale generated plugin metadata. Regenerating first and rerunning the whole suite passed 707 PostgreSQL tests, including paged actuals and preference round trips. Documentation links passed after the guide update.

## Decision memory

Independent synthetic prompts tested four cases. The assistant deferred a previous climb progression after an interruption, omitted memory for an unchanged move, excluded a consultation note from the summary, and declined to infer hidden history under Plan. The conversational recap instruction was clarified to distinguish it from the optional saved decision. Server checks cover structure, length and integrity. Free-text sensitivity still requires review.

Final local verification passed generation and Claude sync, pnpm check (2,159 unit tests), 710 PostgreSQL cases, the production build and 16 browser checks on desktop and phone. The new combined review test first used a browser response as an API response, selected a checkbox by position and assumed a fixed change count. It now waits for the labeled acknowledgement and the enabled application action. All four combinations of device and theme verified the separate deletion confirmation, visible decision, hiding, subsequent assistant read and link to the original proposal. Inspection of the light mobile preview prompted a contrast correction and a shorter standard summary. The final unit run also checked feedback through both Garmin and Apple Health links. Documentation and local links passed across 148 files after the decision record was added.

Migration 006 was exercised on synthetic storage only. These are targeted browser runs, not an exhaustive browser or assistive technology audit. No private deployment or merge was performed.
