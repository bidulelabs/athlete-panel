# Calendar workout drag and drop

The owner requested desktop rescheduling, precise placement within a day, and preservation of plan membership. The Calendar plugin supplies the gesture. Training validates and saves each move through its existing owner commands and audit transaction. [Issue 170](https://github.com/bidulelabs/athlete-panel/issues/170) · [Feature specification](../features/training-workspace.md#dragging-scheduled-workouts)

## Local verification

Verification ran on the pull request branch based on `main` at `0a09ac1` on 2026-11-30, using isolated synthetic PostgreSQL 17 databases. The browser ran the production build with the installed Chromium 156 because the Playwright browser download returned HTTP 403. [Verification workflow](../development.md#verification)

- The production web and worker builds passed.
- The repository checks passed, including both TypeScript checks, all 985 unit tests, plugin boundaries and documentation links.
- All 362 database integration tests passed.
- Desktop Chromium verified exact insertion, cancellation, same-day and cross-week moves, reload persistence, single-step Undo, and recovery after a concurrent insertion, a lost response and a failed read after a committed save. Reloading a rejected move after navigating to another week kept the newly selected week visible. Visual inspection confirmed the destination outline and insertion line in light and dark themes.
- Across five calendar, inspector and workspace browser suites, 53 scenarios passed and three were skipped on the devices they do not target. Phone checks covered opening details, editing the plan day and saving a manual log in both themes.

## Navigation during a save

On `6ff75f2`, Chromium reproduced both review findings. Leaving Calendar before a move response was lost hid **Reload saved data** on return. Using **Next week** during a slow move let the saved workout take keyboard focus.

- Four new regression tests passed in desktop Chromium and WebKit. They cover returning before or after the response, retrying a failed reload without sending a second move, reloading the selected week, and preserving focus on week navigation and the date field.
- Across eight Chromium suites, 89 tests passed and nine device-specific cases were skipped. The repository checks, 985 unit tests, 362 PostgreSQL 17 integration tests and both production builds passed.

## Rejected moves and drops between cards

On `c88ad47`, Chromium reproduced the missing stale-edit reason, the success announcement after an unanswered move that never reached the server, and the insertion line disappearing when the pointer entered the gap between two scheduled cards.

- The browser scenarios now exercise a real stale-revision rejection and lost replies both before and after a commit. They check the live announcement, focus, and the saved date and order after recovery.
- Releasing in the gap saved the indicated placement after a full reload. Escape over the same valid destination sent zero writes. The insertion line and destination outline were visible in light and dark themes.
- A Training-engine regression covers both a same-day reorder and a cross-day insertion beside a completed session. Both preserve its recorded completion and exact place in the requested order.
- Nine Chromium suites passed 110 desktop and phone scenarios, with 12 device-specific skips. All ten desktop Calendar drag scenarios passed in WebKit. The repository checks passed with 986 unit tests, and all 362 PostgreSQL 17 integration tests passed. The production web and worker builds completed on retry after the pinned Next.js version displayed its upgrade notice.

## Verification with the month picker — 2026-12-01

The rebase combines workout dragging with the month picker and the calendar injury confirmation. The keyboard regression test now focuses the **Go to date** button while a move is saving.

The production web and worker builds passed. `pnpm check` passed, including 1,021 unit tests, and all 396 integration tests passed on isolated PostgreSQL 17. Five Chromium suites passed 88 desktop and phone scenarios with 10 device-specific skips. They covered workout placement, keyboard focus, month navigation, injury cards and workout logging. In both themes the desktop screenshots show the destination outline and insertion line between workouts.
