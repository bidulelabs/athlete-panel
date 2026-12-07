# Calendar navigation

## Authority and scope

The owner requested implementation of [issue 125](https://github.com/bidulelabs/athlete-panel/issues/125) on 2026-11-12, explicitly including sticky weekday labels. Scope: sticky date controls and desktop weekday labels, desktop day add cards, touch/keyboard access, predictable date reveal and focus/position preservation. Cross-page scroll restoration, keyboard shortcuts and visibility filters remain deferred.

Behavioral authority is the [training workspace specification](../features/training-workspace.md#persistent-calendar-navigation-and-day-creation); visual conventions live in [DESIGN.md](../../DESIGN.md). This task changes no training rules, persisted contracts, permissions, plugin composition or migrations. Ownership is unchanged, so no architecture rewrite or ADR is needed.

## Implementation

- Calendar-local sticky band with aligned weekday columns and measured scroll clearance; shared date controls accept a navigation handler.
- Desktop add control below all day cards, revealed without layout shift; visible phone date-rail controls retain the existing creation chooser.
- Explicit date navigation waits for its loaded range; failed reads retain the existing error/retry behavior.
- New browser scenarios use synthetic populated/empty days, both themes and desktop/phone viewports.

## Verification

Completed locally on 2026-11-12. Canonical commands remain in the [development guide](../development.md#verification).

- Dependency installation used the pinned lockfile.
- The standard disposable database start encountered occupied port 55439. Existing previews were left running. A task-specific copy of the test Compose configuration uses project `athlete-panel-issue125-test` and loopback port 55525, with separate integration and browser databases; the browser app uses port 3025.
- `pnpm check` passed: formatting, lint (zero errors; repository warnings remain), registry/contracts/skill freshness, import boundaries, both type checks, 49 unit files / 406 tests, and documentation content/local links.
- `pnpm test:integration` passed: 19 files / 276 tests against this task's isolated test database, including domain and operational checks.
- `pnpm build` passed for the final application and worker. The generated Next declaration's local build-path change was restored to keep it out of the feature diff.
- Relevant browser suites passed against a fixed copy of the final production build: calendar navigation, cards, state/linking, week starts, weekly summaries, workout inspector and workspace. Result: **74 passed, 4 existing project-specific skips**. All 10 new navigation scenarios passed, including rejected out-of-range input, failed-load retry, timezone Today, same-week reveal, hover/keyboard creation, all four dated editors, empty days and unchanged scroll/focus on cancellation.
- Visually inspected synthetic desktop and phone captures in both themes, including the 320px phone layout. Local evidence is under `.runtime/calendar-navigation/`; detailed logs are `.runtime/issue125-check.log`, `.runtime/issue125-integration.log`, `.runtime/issue125-build.log` and `.runtime/issue125-browser-final.log`.
- The initial new browser run exposed an ambiguous alert selector (the framework also supplies an alert), corrected by scoping to the workspace error. An intermediate broader run was interrupted after rebuilding replaced files under its running server; the final run used a separate build copy and passed. Neither result was counted as successful verification.
- Applied framework validation to the feature, design, changelog and this record: requirements/acceptance/source alignment, local links, scope/deferred work, and activation/rollback statements checked. No new architecture decision, diagram, public data contract or migration was introduced.
- The temporary app server was stopped and this task's test container/network removed after verification. Existing previews were left running; local screenshots and logs remain available.

## Activation

No real server has been deployed. Normal rebuild/restart and browser reload activate the change. No composition, migration or configuration update is required; the previous code can use the same database.

## Owner-requested local preview

After implementation, the owner requested a running local app on 2026-11-12. The final build snapshot is running at `http://127.0.0.1:3025` with its worker and an isolated synthetic database on port 55525. The demo includes three weeks of workouts plus populated note days for scroll/add testing. Browser smoke verification confirmed readiness, successful login, 21 calendar dates, seven weekday labels and a sticky navigation band after scrolling. Web and worker run in the background; their PIDs/logs are under `.runtime/issue125-preview-*`. This preview was intentionally left running for the owner and contains no personal athlete data.

## PR preparation

The owner reviewed the local preview and requested a PR on 2026-11-12. Rebased onto `main` at `8ffdfe3`, preserving the day groups/full-date names, first-workout heading and shared-control transition changes from issue 106. Updated its empty-day accessibility assertion to the dated **Add to** chooser introduced here; both changelog entries remain intact.

Fresh verification of the combined branch passed: `pnpm check` (50 unit files / 411 tests, both type checks, lint and documentation), `pnpm test:integration` (19 files / 276 tests), and `pnpm build`. Eight relevant browser suites, now including calendar accessibility, passed **82 scenarios with 4 existing project-specific skips**. Logs are `.runtime/issue125-pr-{check,integration,build,browser}.log`. Browser checks used a separate synthetic database and fixed build on port 3026; the owner's preview on port 3025 was not modified.

## Review follow-up — 2026-11-13

- Accepted the [pending-load regression-test comment](https://github.com/bidulelabs/athlete-panel/pull/127#discussion_r4556328554). The test now selects 16 January, which already exists in the loaded 7–27 January grid, while holding the new 14 January range request. It asserts unchanged scroll position after effects/painting and before releasing that request, then checks failed-load recovery and the successful retry. Native input focus happens before the scroll baseline; the held request is released even if an assertion fails.
- The [36px spacing observation](https://github.com/bidulelabs/athlete-panel/pull/127#discussion_r4556328564) describes the intended tradeoff. Reserving the footer keeps the add control below all cards without shifting cards or changing week height on hover/focus, as required by the approved scope. Phone date-rail actions reserve no second footer. Kept the layout and made this choice explicit in the design record.
- Verified the strengthened scenario against an isolated build with only the loaded-range guard removed: both desktop and phone failed at the new scroll assertion (unexpected movement of 1,193px and 3,172px respectively). The real build passed the same scenario on both. Original source and production build were restored automatically; no runtime code change is included in this follow-up. Evidence: `.runtime/issue125-review-{guard,mutant-test,restored-build}.log`.
- Final verification passed: `pnpm check` including 411 unit tests, the restored production build, and all 10 navigation browser scenarios in both themes/form factors. The existing integration results remain applicable because this follow-up changes only a browser test and documentation. Final logs: `.runtime/issue125-review-check.log` and `.runtime/issue125-review-browser-final.log`. Temporary test servers were stopped; the owner's local preview was left unchanged.

## Rebase verification — 2026-11-13

Rebased onto `main` at `849e18d`, including the plan phases and weekly targets from #105 and #129. The only conflict was in the changelog; both feature entries and the upstream upgrade guidance were preserved. The calendar retained the new weekly duration targets alongside its sticky navigation. A range comparison confirmed no other changes to the two rebased commits.

Fresh verification passed: `pnpm check` (56 unit files / 471 tests, both type checks, zero lint errors and documentation validation), `pnpm test:integration` (21 files / 288 tests), and `pnpm build`. The eight relevant calendar/accessibility, inspector and workspace browser suites passed **86 scenarios with 4 existing project-specific skips**, including weekly phase targets and desktop/phone coverage in both themes. Logs are `.runtime/issue125-rebase-{check,integration,build,browser}.log`.

Browser verification used a separate synthetic database and fixed production build on port 3026. The temporary test server was stopped; the owner's preview on port 3025 was left unchanged. No real server deployment was performed.

## Sunday selection on first load, 2026-11-30

On [PR #162](https://github.com/bidulelabs/athlete-panel/pull/162), delaying the first Monday range reproduced the lost Sunday selection on desktop and phone. Both showed January 6 in the picker and then switched to January 7 when the saved settings took effect. The workspace now opens date navigation when the loaded week matches the athlete's timezone and week-start preference. The regression test selects Sunday at the first opportunity and checks that it is visible below the calendar controls.

Local verification passed on synthetic data. The calendar cards, navigation and week-start suites passed all 36 desktop and phone scenarios, including both themes and the injury confirmation. The production build, repository checks (982 unit tests) and 362 integration tests also passed.

## Recovery when the first athlete week fails, 2026-12-01

The [review on PR #162](https://github.com/bidulelabs/athlete-panel/pull/162#discussion_r4751122693) identified a failure after the first workspace response. On both desktop and phone, returning HTTP 500 for the athlete's Monday week left the previous build on “Opening your workspace…”. With the fix, the calendar shows the already loaded Sunday and its note. Settings opens, an unsaved profile edit survives **Try again**, and Sunday can be selected once the correct week loads.

All 50 local browser scenarios across calendar navigation, cards, week starts and the workspace passed on synthetic desktop and phone instances, including both themes. The production build, repository checks (1,012 unit tests) and 393 integration tests passed with the changes from main.

## Month picker on desktop and phone — 2026-11-29

The owner selected the month-picker variant and requested one date range per week. [Issue 164](https://github.com/bidulelabs/athlete-panel/issues/164) records the acceptance criteria. The [training workspace specification](../features/training-workspace.md#persistent-calendar-navigation-and-day-creation) and [design record](../../DESIGN.md#layout) describe the interaction.

The Calendar plugin owns the month grid, the visible day selection and navigation from the pinned week. It uses the workspace’s accepted date bounds and exact anchor, plus the shared popover and sheet. On a narrow calendar only the date heading and summary disclosure stay pinned below navigation. The metrics and expanded details scroll with their week. Opening the picker and browsing months are local operations. Date selection reuses the existing range request and retry path.

Activation uses the existing Calendar plugin registration and the normal application build and restart. Rollback uses the previous application build with the same database.

Screenshots from the synthetic browser tests show the picker and the selected day on both layouts. [Desktop picker](../images/calendar-month-picker/desktop-light-picker.png) · [Desktop selection](../images/calendar-month-picker/desktop-dark-selected.png) · [Phone picker](../images/calendar-month-picker/phone-dark-picker.png) · [Phone selection](../images/calendar-month-picker/phone-light-selected.png)

Verification used isolated PostgreSQL 17 databases on loopback. The production build passed. The repository checks passed, including both type checks, 983 unit tests and documentation validation. All 362 integration tests passed. Thirteen Playwright suites on the finished build passed 132 scenarios with four existing project-specific skips. They covered exact-day selection, keyboard and touch, visible-week arrows, delayed and failed loads, summary expansion, workout inspection and logging in light and dark themes. The desktop picker and the 320px phone sheet were also inspected in the built app. Build and test logs and the light and dark screenshots are in the ignored `.runtime/month-picker/` directory. The local synthetic preview runs on port 3164.

## PR review — 2026-11-30

The original build marked the opening cursor as selected and updated the live date caption when only the first digits of a year had been entered. The picker now reports the explicitly chosen day and commits a typed year on blur or Enter. Browser shortcuts with Alt, Control or Command pass through. Week arrows and Today retain keyboard focus while revealing the requested day. Scrolling clearance applies to calendar content so focusing the sticky toolbar preserves the visible week. [Review of selection](https://github.com/bidulelabs/athlete-panel/pull/168#discussion_r4736890490) · [Review of keyboard navigation](https://github.com/bidulelabs/athlete-panel/pull/168#discussion_r4736890506)

The picker reuses one full-date formatter across the month grid. Its opening cursor remains bounded because the first and last loaded weeks can contain days outside the selectable range. For a Monday start, Previous can reveal 1 January of year 1 while the workspace uses 7 January as the valid request anchor. Activities retains its range control and uses the workspace setter directly.

All 20 navigation scenarios passed on the production build in desktop Chromium and phone emulation. They cover focus and scroll position across repeated week navigation, date selection after retry, partial year entry, tab order in the phone sheet, browser shortcuts and both ends of the supported calendar. The opening-picker screenshots above show the keyboard cursor before the athlete chooses a day.

Twelve related browser suites passed another 116 scenarios, with four existing project-specific skips. They covered Activities, week-start preferences, weekly summaries, workout inspection and logging in both themes. `pnpm check` passed both type checks, all 983 unit tests and documentation validation. All 362 integration tests passed against isolated PostgreSQL. The production build passed on retry after Next.js displayed its dependency advisory. Logs are in `.runtime/month-picker/review-*.log`.

### Choosing a day directly after typing a year

On `f65b7d1`, pressing day 15 after typing 2027 rebuilt the grid before the click completed. All four new browser cases reproduced the lost selection with a desktop mouse and an emulated phone tap in both themes. The picker now keeps the grid under the pointer until the native click and uses the entered year for the chosen day. [Review thread](https://github.com/bidulelabs/athlete-panel/pull/168#discussion_r4739708480)

All 24 Chromium calendar navigation scenarios passed on the fixed production build. The four new cases also passed in WebKit with desktop Safari and iPhone profiles. Additional browser checks covered a canceled mouse drag, selecting December from a January grid and disabling 29 February for a non-leap year. The existing desktop and phone screenshots matched the final build.

The 12 related browser suites passed 116 more scenarios with four existing project-specific skips. `pnpm check` passed with 984 unit tests. All 362 integration tests passed on isolated PostgreSQL. The production build passed on retry after the existing Next.js dependency advisory. Verification logs are in `.runtime/month-picker/year-gesture-*.log`.

## Updating the grid when a year is complete — 2026-12-01

On `8c7fc9f`, typing 2027 changed which day a click would select while the grid and live caption still showed the previous year. In February 2027, entering 2028 also left February 29 out of the grid. Eight browser cases reproduced these failures on the previous build. The two cases for clicking or tapping a day after entering a short year passed on that build. [Year-entry review](https://github.com/bidulelabs/athlete-panel/pull/168#discussion_r4751123027)

The picker now updates its month as soon as the year field contains four valid digits. Focus stays in the field and the workspace stays on its current week until a day is chosen. Shorter entries keep the previous grid and caption while the athlete types. Choosing a day can still complete that entry with one gesture, so clicking 15 January after entering `42` selects 15 January in year 42.

All 28 Chromium navigation scenarios passed on the fixed build. Eight click and tap cases also passed with desktop Safari and iPhone profiles in WebKit. The tests check the weekday column, accessible date, focused year field, first-gesture selection, leap day and partial year entry. Twelve related Chromium suites passed 116 more scenarios with four existing platform-specific skips. The four published screenshots matched the new desktop and phone captures byte for byte.

`pnpm check` passed both type checks and all 984 unit tests. All 362 integration tests passed on isolated PostgreSQL. The production build passed on retry after the existing Next.js dependency advisory. Logs are in `.runtime/month-picker/year-preview-*.log`.

## Rebase onto main — 2026-12-01

Rebased the month picker onto `6f2fb67`, including Apple Health workouts, the Garmin key expiry reminder and calendar injury handling. The picker waits for the athlete’s initial week before enabling its controls. An accepted date jump clears any injury-save confirmation on the previous day, including when both days share a week. The injury, Apple Health and Garmin browser tests choose dates through the picker. On Activities, the Apple Health test uses that page’s own date field.

The production build passed on retry after the existing Next.js dependency advisory. `pnpm check` passed both type checks and all 1,016 unit tests. All 396 integration tests passed on isolated PostgreSQL.

Nine Chromium suites passed 119 desktop and phone scenarios with one existing mobile skip. These include slow initial loads, recovery after a failed first week, saving and dismissing future injury notices, Apple Health activity details, Garmin reminders and workout logging. Eight additional click and tap cases passed in WebKit. The desktop picker and selected-day areas matched the published screenshots, as did both phone captures. Logs are in `.runtime/month-picker/rebase-injury-*.log`.

## Opening Calendar at today on phones — 2026-12-06

[Issue #259](https://github.com/bidulelabs/athlete-panel/issues/259) changes entry into the phone day list. Plain Calendar visits resolve today in the athlete timezone. Dated links carry their requested day, including the first affected date on a proposal receipt. The online and saved grids use the measured toolbar and week heading to position the day. A manual date choice takes precedence over a pending opening request.

A phone browser trace reproduced Back restoring an old scroll position after Calendar had already revealed today. Phone Calendar entries now handle their own scroll restoration. Repeated keyboard week steps update the visible week as soon as the destination is revealed. Nine repeated Chromium checks passed for Back after a failed initial week, keyboard week steps, and choosing a date during a pending load.

On the final production build, six Playwright suites passed 134 checks across desktop Chromium, mobile Chromium and iPhone WebKit. Five phone-only checks skipped desktop and four public-demo checks skipped the private test instance. The runs covered empty and populated days, timezone and week-start differences, Garmin returns, proposal and workout links, logging, overnight foregrounding, and recovery during a workspace outage. Visual inspection confirmed today's heading below the sticky controls on phones and the week planner on desktop in both themes.

`pnpm check` passed with 1,256 unit tests, all 466 integration tests passed on isolated PostgreSQL, and `pnpm build` passed. Logs and screenshots are under `.runtime/calendar-opening/`.

After rebasing onto `9fc4ac7`, the proposal receipt uses the same dated Calendar address helper as Races. The production build and `pnpm check` passed with 1,324 unit tests. All 476 integration tests passed. A focused browser run passed 19 cases on desktop Chromium, mobile Chromium and iPhone WebKit, including links from Races, Preparation, Activities and proposal receipts. Five phone-only cases skipped desktop.

Two mobile CI shards still expected a previously browsed week after returning from Health or Settings. The Health test now checks the phone's current day and the desktop's selected week on both menu and browser Back returns. The week-start test checks the phone's current day after saving the preference, then reopens the fixture date to verify the Sunday boundary and workout totals. All 14 Health history and week-start scenarios passed locally across mobile and desktop Chromium.

The PR review identified a reconnect that turned a plain Calendar address into a dated link. The live workspace now keeps its successful refresh and restores the day and open workout in place. The standalone reader carries its selection into the live document for one load. A subsequent reload follows the original address. Unit tests cover absent, malformed, impossible, out-of-range and valid date parameters.

After integrating `edc696c`, the production build and `pnpm check` passed, including 1,380 unit tests. All 479 integration tests passed on isolated PostgreSQL. Five browser suites passed 122 cases across desktop Chromium, mobile Chromium and iPhone WebKit, with nine phone-only or public-demo cases skipped where inapplicable. Both themes covered reconnecting with a workout open and reloading a plain or dated Calendar address. An initial iPhone assertion looked for a control behind the modal. The corrected test checks the live workout action inside the open dialog.

A second review found that reconnect could briefly show the previous week. A delayed-response test reproduced the stale first request on `9ee70b7`. With the fix, the first request follows the date visible in the saved reader. The test switches weeks again while that request is pending and confirms that the saved workout stays open until the matching live week arrives. It passed on mobile Chromium and iPhone WebKit. New unit cases cover workout UUID parsing and which date and workout open when browser history and the link disagree.

On the branch with `af8a043` integrated, the production build, `pnpm check` with 1,402 unit tests, and all 479 integration tests passed. The Calendar navigation, offline Calendar, workspace, week-start and Health history browser suites passed 122 cases. Nine cases were skipped for inapplicable device or public-demo configurations.

The renamed `applySavedReview` reads the saved selection before the request and again when the response arrives. It returns true when the reviewed day requires a different week from the one requested. The production build and `pnpm check` passed, including 1,402 unit tests. All eight focused reconnect cases passed on mobile Chromium and iPhone WebKit.
