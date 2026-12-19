# Workout completion execution record

Workout completion now starts in the inspector shared by Calendar and Training plans. The [training workspace specification](../features/training-workspace.md) defines the recording rules and the [design system](../../DESIGN.md#workout-inspector-and-dialogs) defines the layout.

## Implementation

- Calendar cards open details and show the saved result. The banner was removed in [#436](https://github.com/bidulelabs/athlete-panel/pull/436). This change removes the save controls under cards. Today navigation, date highlighting, card descriptions and the weekly summaries remain.
- Calendar and Training plans share the same [inspector controls](../../plugins/training/inspector-completion.tsx). The quick action copies known planned values. The detailed editor records actual values. Both use the existing revision-checked command and history. A first save offers Undo once in the footer. After an edit, Undo restores the previous log while Clear completion removes the manual result.
- The inspector reserves space for the actual header and footer. Pending requests lock the selected workout across inspector mounts. Focus returns to a usable control, and a stale request or missing response offers a reload.
- No training rule, public runtime schema, migration or deployment changed.

## Local verification

All checks used synthetic fixtures. Integration and browser work used separate disposable databases in the local PostgreSQL test service. No production server or athlete data was used.

- The production web and worker builds succeeded. Repository checks covered formatting, lint, generated files, dependency boundaries, both TypeScript configurations, unit tests and documentation links. ESLint reported warnings with zero errors. The rebased branch passed 2,377 unit tests and 830 integration tests. A local process cleanup test initially returned `EPERM` and passed both in isolation and on the full rerun.
- The eight [completion scenarios](../../tests/e2e/mark-completed.spec.ts) passed on each of desktop Chromium, Pixel 7 Chromium and iPhone 13 WebKit, for 24 passes. They exercise both themes, a repeated activation during a delayed write, card and inspector consistency, actuals, editing, both forms of undo, a refused save, a lost response, reopening while saving and conflicting writes. Tests that intercept requests block the service worker so WebKit cannot send the write around the test handler.
- Before rebasing, the broader [inspector](../../tests/e2e/workout-inspector.spec.ts), [completion details](../../tests/e2e/completion-details.spec.ts), [edit review](../../tests/e2e/edit-review.spec.ts) and [elevation](../../tests/e2e/manual-elevation.spec.ts) run passed 102 scenarios, with two device-specific skips. A selection covering keyboard navigation, overlays, linked recordings, plans, manual logging and card state passed 34 scenarios with four device-specific skips. These selections overlap.
- [Offline review and reconnect](../../tests/e2e/offline-calendar.spec.ts) passed six scenarios across desktop Chromium, Android Chromium and iPhone WebKit in light and dark themes. With the service worker enabled, an additional check opened a plan, completed a session, undid it, recorded 49 minutes, edited it to 53 minutes in Calendar, restored 49 minutes and cleared the log in both themes on desktop and iPhone emulation.
- Visual checks used 1600px desktop, 390px iPhone and 320px phone widths. The first long-workout inspection exposed a footer below the desktop viewport while the page heading was visible. The corrected layout uses the current calendar position and keeps both actions fully visible when scrolling. Phone checks used browser emulation. Physical devices and assistive technology were not tested.

## Calendar heading follow-up

The seasonal recap shares the title row with **Add workout**. Phones show the trophy and plus with 44px touch targets. Header notices still use a separate row.

- The [year recap tests](../../tests/e2e/year-recap.spec.ts) check alignment from 320px to 1440px, keyboard order, activation and seasonal availability. The calendar, recap and inspector selection passed 22 tests, with two phone-only cases skipped on desktop.
- In both themes, tapping the trophy and plus opened the corresponding sheets in iPhone WebKit emulation and at 320px in mobile Chromium. The workout inspector remained accessible.
- Four [Garmin reminder](../../tests/e2e/garmin-key-expiry.spec.ts) checks and six offline review and reconnect checks passed in the rebuilt application.
- The production build and repository checks passed again, including all 2,377 unit tests. Lint reported warnings and no errors. The integration run above predates the heading change.

## Review follow-up

- Completing from Calendar deliberately takes two actions. Open a card, then choose **Complete as planned**. This costs one extra tap compared with the former card button. It keeps every card focused on the prescription and lets the athlete check the session before saving, especially on days with several workouts.
- The [Training plans inspector](../../plugins/training/inspector-completion.tsx) distinguishes opening a draft from sending a change. A lost connection still allows Edit, Log workout and Link an activity. Submissions and direct changes wait for reconnection. A pending write or required reload still blocks conflicting actions. The saved Calendar remains read-only.
- The planned totals and the early-training hint now have distinct selectors. The [Zwift export tests](../../tests/e2e/cycling-zwo-export.spec.ts) check that downloads work for both scheduled and undated rides. Only the dated ride offers completion, consistent with the [training engine](../../plugins/training/engine/handlers/completion.ts).
- Reproduced the ambiguous totals selector and the offline draft lock on the earlier build. On the rebuilt app, all 14 focused cases passed on desktop and phone Chromium, including the export checks in both themes. The planned totals and disconnected inspector tests also passed in iPhone WebKit emulation.
- All 28 selected completion and offline cases passed. The full plan-to-calendar workflow, including save, edit, undo and clear, passed in both themes on desktop Chromium and iPhone WebKit emulation. The repository checks passed with 2,377 unit tests and no lint errors. All 830 integration tests passed.

## Screenshots

The desktop and phone inspectors show the same synthetic threshold session. The phone heading is shown separately because the inspector fills the phone screen.

| Theme | Desktop Chromium | iPhone heading (WebKit) | iPhone inspector (WebKit) |
| --- | --- | --- | --- |
| Light | [Desktop](../images/workout-completion/desktop-light.png) | [Heading](../images/workout-completion/phone-header-light.png) | [Inspector](../images/workout-completion/phone-light.png) |
| Dark | [Desktop](../images/workout-completion/desktop-dark.png) | [Heading](../images/workout-completion/phone-header-dark.png) | [Inspector](../images/workout-completion/phone-dark.png) |
