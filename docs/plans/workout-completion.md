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

## Screenshots

The same synthetic threshold session is open in each view. On desktop the inspector sits beside the week. On a phone the controls stay at the bottom as the workout scrolls.

| Theme | Desktop Chromium | iPhone WebKit emulation |
| --- | --- | --- |
| Light | [Desktop in light mode](../images/workout-completion/desktop-light.png) | [Phone in light mode](../images/workout-completion/phone-light.png) |
| Dark | [Desktop in dark mode](../images/workout-completion/desktop-dark.png) | [Phone in dark mode](../images/workout-completion/phone-dark.png) |
