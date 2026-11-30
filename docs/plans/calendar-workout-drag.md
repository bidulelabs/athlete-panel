# Calendar workout drag and drop

The owner requested desktop rescheduling, precise placement within a day, and preservation of plan membership. The Calendar plugin supplies the gesture. Training validates and saves each move through its existing owner commands and audit transaction. [Issue 170](https://github.com/bidulelabs/athlete-panel/issues/170) · [Feature specification](../features/training-workspace.md#dragging-scheduled-workouts)

## Local verification

Verification used isolated synthetic PostgreSQL 17 databases on 2026-11-30. The browser ran the production build with the installed Chromium 156 because the Playwright browser download returned HTTP 403. [Verification workflow](../development.md#verification)

- The production web and worker builds passed.
- The repository checks passed, including both TypeScript checks, all 841 unit tests, plugin boundaries and documentation links. The final unit run used the host's child-process reaper and ran separately from Chromium. These conditions resolved an earlier process-lifecycle failure and a timeout in the Markdown suite.
- All 344 database integration tests passed.
- Desktop Chromium verified exact insertion, cancellation, same-day and cross-week moves, reload persistence, single-step Undo, and recovery after a concurrent insertion, a lost response and a failed read after a committed save. Reloading a rejected move after navigating to another week kept the newly selected week visible. Visual inspection confirmed the destination outline and insertion line in light and dark themes.
- Across five calendar, inspector and workspace browser suites, 53 scenarios passed and three were skipped on the devices they do not target. Phone checks covered opening details, editing the plan day and saving a manual log in both themes.
