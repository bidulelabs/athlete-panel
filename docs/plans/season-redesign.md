# Season workspace implementation

The combined Plans and Races mockups guided the layout. The application keeps its existing sidebar and mobile navigation. The [training workspace](../features/training-workspace.md#training-plan-overview-and-review), [phases](../features/plan-phases.md), [course analysis](../features/race-analysis.md) and [race preparation](../features/race-preparation.md#season-block) specifications define the workflows. The [eleven race audit findings](races-workflows.md) remain regression requirements.

## Implementation

- Training owns the plan switcher, volume chart, weekly schedule and phase comparisons. It reuses the plan dialog, workout inspector, revision checks, log and undo actions. Calendar targets remain separate when plan and calendar weeks differ.
- Race analysis owns the overview, station controls, course selection and season browser. It supplies the plan-week race summary through its existing optional contribution. The route and profile keep the same selected course position. Legacy calendar links open Course or Preparation.
- The [design record](../../DESIGN.md#season-workspace) covers the common layout. The changes use existing services and persistence. No schema, migration, manifest, navigation or deployment changes are needed.

## Verification

All interactive checks use synthetic data. Database integration checks and browser tests use separate isolated local test databases. There was no private server deployment.

| Area | Evidence |
| --- | --- |
| Weekly arithmetic | [Unit coverage](../../tests/unit/plan-volume.test.ts) for performed dates, partial and skipped sessions, missing durations, gaps, unscheduled plans and phase boundaries |
| Combined path | [Season browser coverage](../../tests/e2e/season-workspace.spec.ts) in light and dark on desktop and phone, including a confirmed move on desktop, completion and undo, plan day prefilling, phase navigation, course selection and return to the correct week |
| Existing race protections | [Workflow tests](../../tests/e2e/races-workflows.spec.ts) include navigating to Upcoming while a save is in flight, plus same-day pin focus and all prior audit workflows |
| Local integration | `pnpm test:integration` passed 861 tests in 51 files |
| Layout review | Synthetic screenshots of all six views at 320, 412, 768, 1024 and 1440 CSS pixels in both themes. The first tablet pass revealed word breaks in narrow columns, leading to a row layout when seven columns cannot fit. |
| Repository | `pnpm check` passed including 2,393 unit tests and documentation checks. ESLint reported 461 warnings and no errors. |
| Production build | `pnpm build` passed for web and worker. |
| Browser regressions | 374 targeted Playwright cases passed across desktop and phone projects. After the responsive layout adjustment, 10 cases passed again on the final build, including explicit checks for the tablet week layout and the weekly target editor. |
| Final responsive review | All 60 combinations of six views, five viewport widths and two themes fit without page-level horizontal overflow in Chromium. Mobile checks used emulation. |

## Season UX audit follow-up

The twelve changes use the existing Training and Race analysis plugins. The shared sidebar and mobile navigation remain unchanged. The plan picker still opens the full details dialog and older links still work. No database or server configuration changes are required.

| Phase | Audit findings | Behavior |
| --- | --- | --- |
| 1. Plan and day selection | 01, 02, 11 | Both add actions share the chosen day. Today selects the athlete’s local date. Your plans opens a popover or sheet and new plans become current. An empty plan has explicit first steps. |
| 2. Daily training | 05, 07, 10 | Today opens the workout inspector. Partial sessions show recorded and planned time. Only aligned, fully measured weeks get a range comparison. Move to day confirms the destination and follows the workout across weeks. |
| 3. Weekly volume and Timeline | 03, 04, 08, 09 | Week numbers and plots share a control with arrow navigation. Paging keeps a stable scale. A plan starts on its dates. Phases and race pins have full-size alternatives in the dates list. Nearby pins use separate rows. |
| 4. Race review | 06, 12 | Selecting a station puts its timing and edit action above the course. Save and cancel return to that station. Phone actions name their destinations and a selected race can be opened from its row. |

### Follow-up verification

- [Marker tests](../../tests/unit/marker-lanes.test.ts) exercise date order, collisions, narrow tracks and overflow with a selected race. [Plan tests](../../tests/e2e/plans.spec.ts) cover both add actions, keyboard focus, a partial workout, missing durations, undated planning and an 18-week comparison.
- [Season tests](../../tests/e2e/season-workspace.spec.ts) exercise desktop drag, confirmed cross-week phone moves, completion, undo, phase editing, station save and cancel and the return to a planned week. [Race tests](../../tests/e2e/race-season.spec.ts) exercise nearby dates and the mobile action on the chosen race.
- Initial runs exposed missing pins in a crowded season and a missing focus return when the desktop popover became a phone sheet while details were open. The follow-up reserves a place for the selected date and restores focus to the replacement control.
- The focused browser suites passed 60 plan and 76 race and Season cases. After the final pin and picker adjustments, 46 selected cases passed, including 18 additional cases covering plan creation, direct edits, adjacent markers, station controls, trainer control and ZWO export. This gives 154 distinct cases across the two Chromium projects. All fixtures were synthetic.
- The final production build and `pnpm check` passed, including 2,395 unit tests, both type checks and documentation validation. ESLint reported 465 warnings and no errors. The isolated integration suite passed 861 tests.
- Ten views at 320, 390, 768 and 1,440 CSS pixels in light and dark produced 80 captures with no page-level horizontal overflow. Separate checks selected two same-day races and the next day’s race at all three phone and desktop widths in both themes. They also verified the scale and paging of an 18-week plan. Phone tests used emulation.

## Current training week

Download the [interactive training week mockup](../design/mockups/season/training-week.html) and open it in a browser. It runs offline with two synthetic plans. Select a week on the timeline, follow the race marker or open the selected week in Calendar. Use the theme switch and **Mockup options** to try both themes and the phone layout. The Calendar and Races views illustrate navigation only.

The simplified plan page opens on the athlete’s local training week. The plan title opens the picker. Open **Plan actions** for details, history, file access and plan creation. Today’s sessions lead to the inspector and the Calendar link follows the selected week. Other weeks highlight a race, a phase focus or a scheduled day.

Weekly volume and Timeline now share one axis. Plan weeks retain their own start dates, and only aligned calendar weeks show a time target. Week workouts and Phases & targets expand on demand. Existing week, phase, plan and race links remain available. No changes were made to storage or the navigation shell.

### Verification

- [Timeline tests](../../tests/unit/season-timeline.test.ts) cover partial phase bands, the next plan boundary, group paging and a race just after the last phase.
- [Plan browser tests](../../tests/e2e/plans.spec.ts) exercise the local week, missing durations, aligned and misaligned targets, plan switching, keyboard access, workout inspection and the Calendar handoff. [Season browser tests](../../tests/e2e/season-workspace.spec.ts) cover moving and logging sessions, undo, phase targets and round trips through Races.
- The production build and `pnpm check` passed, including both type checks and 2,398 unit tests. ESLint reported 465 warnings and no errors. All 861 isolated integration tests passed.
- The two browser suites passed 100 cases in desktop Chromium and emulated mobile Chrome. After adjusting the scroll position to clear the phone header, 14 affected cases passed again on the final build.
- Two synthetic plans, three views, four widths (320, 390, 768 and 1,440 CSS pixels) and both themes produced 48 captures with no page overflow. Final viewport checks at all four widths in both themes confirmed that **Add phase** remains reachable and the date list includes all six nearby races and four phases.

### PR review follow-up

- The weekly summary and plan details stop assigning phases when the next plan starts. Written workouts stay in their original plan. The [week tests](../../tests/unit/plan-volume.test.ts) cover shared phases, the Sunday after a Saturday taper, recorded time and the last schedulable day.
- [Race analysis](../../plugins/race-analysis/manifest.json) declares Training as a dependency and uses [Training’s public entry](../../plugins/training/public/shared.ts) to find the displayed week. Training still checks for the optional race link before offering navigation.
- Both phase editors use the same starting date. Changing plans clears the prior selection. Timeline markers retain keyboard focus access during saves and only reconnect the resize observer when the track changes.
- The production build and `pnpm check` passed with 2,402 unit tests, both type checks and 465 existing lint warnings. The isolated integration suite passed all 861 tests.
- Twelve focused browser cases passed in desktop Chromium and emulated mobile Chrome, including the return from a Sunday race in both themes. In a wider run, 108 of 110 cases passed. The [active plan timeline test](../../tests/e2e/plan-phases.spec.ts) selected the demo plan at the start of the week on both layouts. Both cases passed after moving the browser clock one week ahead.
