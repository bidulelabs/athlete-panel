# Workout details · Impeccable audit

30 November 2026 · Calendar workout inspector · Design proposal

**Use the linked activity block.** Put **View imported activity** and **Unlink activity** directly under **Garmin linked**, above the measurements. The athlete can see what the connection is, inspect its source, or remove it from one place. The existing orange **Edit completion** action keeps its position. [Try the three mockups](index.html) · [Compare the designs](comparison.png)

## What the athlete encounters today

| Priority | Finding | Effect and proposed change |
| --- | --- | --- |
| P1 | The source and its actions are separated. | Seven metric fields precede View. A six-line warning on a 390 px phone then separates View from Unlink. Both buttons look like muted supporting text. Group two labelled controls with the source and put optional measurements behind a disclosure. |
| P1 | Unlink acts on the first activation. | One tap returns the workout to Planned and clears its logged results, effort, reason and notes. Give viewing a direct path and unlinking a confirmation that initially focuses **Keep linked**. |
| P2 | A linked workout still shows a disabled **Link an activity** farther down. | The athlete looking for connection controls finds an unavailable action in another part of the panel. Show the action appropriate to the current link state in one location. |
| P2 | Training plans opens the inspector without a way to view the import. | Calendar supplies the activity-detail callback. The plan inspector omits it, so View is absent there even when a workout has a linked activity. Adopting a design in both places also requires wiring the plan entry point to the read-only detail. |

The current buttons already have accessible names and 44 px hit areas. The existing explanation correctly identifies what unlinking clears and what happens to the imported record. The proposals retain that information at the decision point. [Current phone rendering](original-phone.png) · [Workout inspector](../../../../plugins/training/editors.tsx) · [Calendar entry point](../../../../plugins/calendar/client.tsx) · [Training plans entry point](../../../../plugins/training/client.tsx)

## Three ways to place the actions

Positions below are CSS pixels from the top of the inspector to the top of each button on initial open at 390 × 844. The original rendering and mockups use the same synthetic session.

| Layout | View | Unlink | Trade-off |
| --- | ---: | ---: | --- |
| Current inspector | 658 px | 858 px | Unlink starts below the visible sheet. |
| Linked activity block | 320 px | 371 px | Both actions are beside their source. They scroll away when the athlete reads the session steps. |
| Pinned action bar | 687 px | 687 px | Both stay visible while the workout scrolls. The bar takes up part of the reading area. |
| Recording tab | 372 px | 416 px | Linked workouts open with the recording and both actions together. Reading the prescription takes one tap on **Session plan**. |

All three open a read-only activity detail and return focus to View when it closes. The proposed unlink confirmation explains that the Garmin activity is kept. For this automatically linked example, it also explains how to restore a previous manual log through **Training plans → Recent changes → Undo** before unlinking, and that later edits can prevent Undo. [Phone confirmation](unlink-confirmation.png) · [Linking behavior](../../../features/training-workspace.md#calendar-state-clarity-and-automatic-garmin-linking)

## Impeccable assessment of the current inspector

| Dimension | Score | Evidence |
| --- | ---: | --- |
| Accessibility | 3/4 | Named controls, a described unlink action and adequate hit areas. The two controls have the same appearance despite different consequences. |
| Performance | 3/4 | The source makes three separate activity lookups for the three provider metrics. This is a source observation. The audit did not time a loaded athlete history. |
| Theming | 3/4 | Both themes use the shared palette. The shared link treatment gives both actions the same muted ink as supporting details. |
| Responsive design | 2/4 | The inspector fits its intended widths. Unlink is below the first screen at 390 × 844, and both actions are below it at 320 × 568. |
| Implementation integrity | 3/4 | Status and provider provenance are explicit. Source navigation depends on the caller and the unlink handler immediately submits the mutation. |
| **Total** | **14/20** | **Two major findings and two minor findings in this scope.** |

Impeccable 4.12.0 loaded the project context and scanned the inspector source and its reconstructed light phone view. Its detector reported zero findings there. The action order, viewport measurements and mutation handler supply the evidence for the usability findings. [Impeccable web audit rubric](https://github.com/pbakaus/impeccable/blob/main/skill/reference/audit.md) · [Design system](../../../../DESIGN.md) · [Inspector styles](../../../../plugins/training/inspector.css) · [Shared control styles](../../../../packages/ui/src/styles/shadcn.css)

## Verification

The baseline reconstructs the supplied DOM with project styles and substitute dates and measurements. The three self-contained mockups simulate the calendar, activity detail and completion locally. Verification used Chromium with desktop and emulated touch input.

- All 24 combinations passed across three designs, two themes, a 296 px desktop panel, a 380 px desktop overlay-sized preview, and phones at 390 × 844 and 320 × 568.
- Both actions were visible on initial open in every combination. Each measured at least 44 × 44 px. Their text contrast ranged from 4.73:1 to 16.49:1.
- Open and return, cancel with **Keep linked** or Escape, confirm unlink, reopen the retained recording, and edit or log completion all passed. Keyboard focus returned to the invoking action or moved to **Log workout** after unlinking.
- The footer stayed in place during scrolling. Arrow keys switched the Recording and Session plan tabs. The tested frames had no horizontal overflow.
- Final rendered Impeccable scans reported zero findings on the six phone views and the two desktop comparison views. Its static scan flagged Inter and the dialog backdrop. Both match the existing application.
- The repository documentation check passed for 79 files. A separate check resolved all 11 local references in this audit, including its feature-specification anchor.
