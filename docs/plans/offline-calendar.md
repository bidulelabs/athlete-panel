# Offline calendar execution record

The owner requested the automatic five-week read-only PWA in [issue 159](https://github.com/bidulelabs/athlete-panel/issues/159). The [feature specification](../features/offline-calendar.md) records the behavior.

## Implementation

Calendar projects scheduled workouts into a device-local copy. The web application packages an install manifest, icons and a public build of the regular calendar that can open without the server. The service worker handles calendar document navigation and the public build. IndexedDB holds the workout prescriptions, status and display preferences.

## Verification

The [unit scenarios](../../tests/unit/offline-calendar.test.ts) cover floating dates, timezone and week-start boundaries, workout selection and excluded fields. The [browser scenarios](../../tests/e2e/offline-calendar.spec.ts) use synthetic sessions, the production web build and real service workers. The [release metadata test](../../tests/unit/release-metadata.test.ts) verifies that rebuilding the reader preserves the source fingerprint.

Initial verification used an isolated PostgreSQL 17 instance. `pnpm check` passed, including 474 unit tests, and all 288 integration tests passed, including owner sessions, training mutations and backup recovery.

The production web and worker build succeeded on retry. The pinned Next.js 16.4.3 build reported a dependency security advisory. The full default-composition browser suite passed 345 tests. Thirteen cases target a different viewport or the explicitly enabled printable-week example and were skipped.

All 21 offline browser cases passed across desktop Chromium, Android Chromium and iPhone WebKit emulation. They exercised an unopened interval and strength workout in airplane mode, automatic week rollover while browsing another month, desktop changes on reconnect, interrupted network and storage writes, expiry, revocation, removal and sign-out.

## Pull request verification

After integrating the race-planning changes from `main` at `ddb6680`, the production build passed on retry with the same Next.js advisory. `pnpm check` passed with 840 unit tests, and all 344 PostgreSQL integration tests passed. The 51 browser checks for offline workouts, calendar navigation, workout planning and logging, and the race card all passed.

## Shared calendar interface

After rebasing onto `main` at `0a09ac1`, the saved view uses the regular workspace shell, week grid, workout cards and workout detail panel. Losing the connection with a saved workout open preserves that workout and the selected week. Opening the app in airplane mode uses the same components. A compact banner identifies the saved view. Its **Offline details** disclosure includes the covered dates, update time, access deadline and removal action.

`pnpm check` passed with 984 unit tests, and all 362 PostgreSQL integration tests passed. The production web and worker build passed on retry after the existing Next.js 16.4.3 advisory.

The browser run passed 184 cases for Calendar, workspace navigation, editing and logging, accessibility and race views. Four cases apply only to another viewport. All 24 offline cases passed across desktop Chromium, Android Chromium emulation and iPhone WebKit emulation. They compared the live and saved layout in both themes, reopened a workout in airplane mode, kept the same workout open across a disconnect and reconnect, and read an older device copy while Wi-Fi was connected but the server was unreachable.

The phone previews show a saved week with a strength workout and a completed interval run in airplane mode. Both use synthetic data. [Light theme](../images/offline-calendar/phone-light.png) · [Dark theme](../images/offline-calendar/phone-dark.png)

## Silent online saves

The owner requested that saving be implicit while the calendar is online. The first save and subsequent successful refreshes happen in the background. Open **Offline details** in the Calendar footer to check the dates, last update and expiry, or remove the copy. Calendar shows a notice if the first save fails or a refresh leaves a previous copy in use.

The production build passed on retry after the existing Next.js advisory. The repository checks passed with 984 unit tests, and all 362 PostgreSQL integration tests passed. The focused browser suite passed 75 cases, including all 27 offline cases, with two viewport-specific skips. Desktop Chromium and emulated Android and iPhone browsers exercised a slow first save, an interrupted refresh, and offline launch in both themes.

Installing from a physical phone’s home-screen menu remains a manual device check. Production activation follows the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation).

## Integration with the v0.6.0 calendar

PR #160 was rebased onto `88a9feb` on 2026-12-01. The live and saved calendars share the month picker, week headings and day selection. Picking an unsaved week moves keyboard focus to its **Unavailable offline** notice. Desktop workout drag-and-drop stays available online, along with activity provider details and the Garmin key expiry notice.

A mobile range retry exposed a save finishing after the device’s session deadline. The renewal notice now stays visible while navigating, and a late save cannot change it to a removal or success message.

`pnpm check` passed with 1,024 unit tests. All 396 integration tests passed against an isolated PostgreSQL 17 database. The production web and worker build passed on retry after the pinned Next.js version displayed its existing advisory.

The browser regression run passed 219 cases, including all 27 offline cases, across desktop Chromium, emulated Android Chromium and emulated iPhone WebKit. Twelve cases were skipped by their viewport conditions. The subsequent Tailwind 4.3.5 update from `main` produced byte-identical production stylesheets, browser JavaScript, offline reader and service worker. All 37 targeted cases passed again on that build, covering offline use, month picking, range retries and workout placement.

## Reader preparation and saved details

The online footer and offline banner share the dates, expiry and removal control. The footer keeps only the saved date range and timestamps in memory. Saved tabs use the device’s removal marker to pick up a deletion when the browser lacks BroadcastChannel.

Concurrent workspace refreshes share one check that the offline reader is available. The 15-second deadline covers service worker registration, activation and the reader’s reply. The next online refresh retries after a timeout. The [browser tests](../../tests/e2e/offline-calendar.spec.ts) exercise a stalled registration across a week change and removal with another saved tab open.

`pnpm check` passed with 1,024 unit tests. All 396 PostgreSQL integration tests passed. The production web and worker build passed on retry after the pinned Next.js advisory. The browser run passed 95 cases, including all 33 offline cases, with two viewport-specific skips. Desktop and iPhone previews showed the expanded details in both themes. The light and dark iPhone calendar screenshots matched the existing PR previews byte for byte.

## Linked workouts across connection changes

The rebase onto `main` at `e4faa6b` brings the Garmin and Apple Health activity controls into the shared workout inspector. If the connection drops while an imported recording is open, its dialog closes and the athlete can keep reading the selected workout and its completion status. Reconnecting restores **View imported activity** and **Unlink activity**. The test links a synthetic Garmin recording through the training API and opens it again after reconnecting. [Browser regression test](../../tests/e2e/offline-calendar.spec.ts)

The production web and worker build passed. All 1,024 unit tests and 396 PostgreSQL integration tests passed. Desktop Chromium, emulated Android Chromium and emulated iPhone WebKit passed the linked-workout transition on the production build. The iPhone offline calendar screenshots in both themes matched the PR previews byte for byte.

## Calendar review follow-up

The Calendar keeps an open workout, completion, context or activity-link form mounted during a connection loss. It holds the draft in the tab until the athlete reconnects, cancels or reaches the verified session deadline. Completion and link forms retain the workout revision the athlete opened, so a change from another device can surface as a conflict. The application and saved reader accept confirmed session rejection from Athlete Panel. A gateway denial preserves the saved weeks and their existing deadline.

Saved workouts now require their workout ID and sport key, including a null sport for rest days. An online save replaces an incomplete preview copy. The browser scenarios continue to cover a device that reports Wi-Fi while its private server is unreachable. [Regression coverage](../../tests/e2e/offline-calendar.spec.ts)

After merging `main` at `c6ce38a`, the production web and worker build passed. The repository checks passed with 1,026 unit tests, and all 398 PostgreSQL integration tests passed. The focused production browser suite passed 145 cases, including all 54 offline calendar cases across desktop Chromium, emulated Android Chromium and emulated iPhone WebKit. Three cases applied only to another viewport. The open draft notice and retained input were verified in both themes on desktop and iPhone emulation. Both iPhone offline calendar previews still matched the checked-in images byte for byte.

## Integration with activity sport corrections

The rebase onto `main` at `fe40374` keeps the shared sport selector. Calendar retains the athlete’s selection if the connection drops while correcting a recording. Both **Save sport** and **Use imported sport** wait for reconnection. The browser scenarios exercise both actions on a linked Apple Health recording in light and dark themes. [Activity sport scenarios](../../tests/e2e/activity-sport.spec.ts)

The production web and worker build passed, along with 1,029 unit tests and 407 PostgreSQL integration tests. The focused browser run passed 69 cases, including all 54 offline calendar cases across desktop Chromium, emulated Android Chromium and emulated iPhone WebKit. One calendar layout case applies only to the desktop viewport.

## Five-week coverage with date-limited workspace reads

The rebase onto `main` at `112aba5` retains the three-week on-screen request. When that response cannot supply the entire offline window, Calendar separately requests all 35 dates using the normal calendar workout scope. A failed first read leaves the range unsaved. A failed replacement leaves the previous complete copy and update time available. [Review finding](https://github.com/bidulelabs/athlete-panel/pull/160#pullrequestreview-6152524710)

The production web and worker build, 1,029 unit tests and 410 PostgreSQL integration tests passed. The browser regression starts in an unrelated month, interrupts the five-week read, retries successfully, and then interrupts a replacement. Desktop Chromium, emulated Android Chromium and emulated iPhone WebKit each reopened the never-viewed workout instructions on the first and last saved dates in airplane mode. [Browser regression](../../tests/e2e/offline-calendar.spec.ts)

## Integration with live page controls

The rebase onto `main` at `4416955` keeps the owner’s live page choices in the shared navigation and extension slots. On a cold offline launch, the public reader omits pages whose availability requires the server. It continues to open the saved Calendar directly. [Live page scenarios](../../tests/e2e/printable-week.spec.ts)

The production web and worker build passed. The repository checks passed with 1,031 unit tests, and all 415 PostgreSQL integration tests passed against an isolated instance.

All 79 focused browser scenarios passed, including 57 offline calendar cases. The further rebase onto `main` at `d6508c4` retains the new agent archive fields in the online workspace. Calendar still writes only its five weeks of workout details and display preferences to the device.

On that base, the production build, 1,031 unit tests, 417 PostgreSQL integration tests and 61 offline calendar and agent archive browser cases passed. The full mobile CI suite exposed a test closing its workspace request while offline sync was still reading. The backup and onboarding suites now wait for their intercepted requests during teardown. All 84 desktop and mobile cases passed across three consecutive runs.

The desktop CI trace showed the history view closing an intercepted response and a calendar drag finishing before it submitted a move. The history suite now lets its requests finish, and the recovery test waits for the insertion marker before it drops the workout. Eight history cases and five consecutive drag-recovery checks passed.

## Integration with recorded strength loads

On `main` at `76dbe82`, the online inspector compares planned and recorded weights and warns before an unlink clears recorded loads. Calendar keeps the weight and equipment fields in an open completion draft during a disconnect. The offline prescription continues to store the planned weights and completion status. The production web and worker build, 1,037 unit tests and 423 PostgreSQL integration tests passed. [Strength logging scenarios](../../tests/e2e/sport-planning.spec.ts)
