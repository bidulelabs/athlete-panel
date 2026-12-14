# Adaptive coaching implementation record

See the [feature specification](../features/adaptive-coaching.md). Verification uses synthetic data. No private deployment.

## Access, injuries and feedback

The independent skill exercise used four synthetic conversations on 14 December 2026. The assistant offered easy flat trail running with a question about recent duration, refused a correction starting outside the authorized window, asked which of two knee entries was the duplicate, and declined to record discomfort or an injury under Plan. The exercise exposed a missing routing hint. The planning skill now names the injury and feedback workflows. This is a sample of model behavior, separate from API enforcement.

Generation, Claude adapter sync, build and check passed (2,156 unit tests, 147 documents). PostgreSQL passed 705 tests. The deletion test also passed after adding an assertion on preserved workout feedback. The first browser run passed 42 of 56 cases. Sorting selected race IDs, omitting unchecked race options and explicitly choosing broader access for unplanned creation or a plan move fixed the 14 remaining cases. All 14 passed on rerun along with four new injury and feedback cases on desktop and phone in both themes. The suite uses synthetic local instances.
