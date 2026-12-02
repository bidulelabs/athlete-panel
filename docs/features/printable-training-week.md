# Feature: Printable training week

## Purpose and scope

Provide an optional print view of one week’s prescribed training. It is a small reference for building a personal source plugin across sports, using public data and shared UI without new storage or services.

Outside scope: recorded activity/completion reports, training edits, automatic PDF generation, external services and background jobs.

## Intended behavior

Specification status: approved scope. Requirement source: [issue #114 and the owner’s decision](https://github.com/bidulelabs/athlete-panel/issues/114#issuecomment-6794250299), followed by the owner’s implementation request in this chat on 2026-11-11 to remove Cycling & sleep and add the printable example disabled by default.

The default release bundles the example and starts it off on fresh installs. The owner can turn the page and its navigation entry on or off immediately in Plugins. Direct bookmarks use the same saved choice. The owner requested this change in [issue #184](https://github.com/bidulelabs/athlete-panel/issues/184). Cycling & sleep is removed. The replacement can preview a selected week, list planned sessions in date/session order, include prescribed intervals and strength exercises, optionally include notes, and invoke browser printing/Save as PDF. It follows the athlete’s week-start and units preferences and preserves unknown values. It is read-only and works without an agent after activation.

Implementation choices within that scope: the page uses the workspace’s loaded week anchor and date navigation; notes start excluded. Notes include workout descriptions, interval notes and exercise instructions. Plan descriptions, unrelated calendar notes, profile goals and completion notes are never printed. Completed/skipped workouts retain their original prescription and scheduled date; imported activities and recorded actuals are excluded. Unscheduled plans have no printable date. All seven days are shown, distinguishing an explicitly prescribed rest day from a day with no planned session. Long weeks may use multiple pages instead of shrinking or truncating prescriptions. Paper size/margins and PDF destination remain browser choices.

## Acceptance scenarios

| Situation or input | Expected observable result | Verification |
| --- | --- | --- |
| Default composition | The reviewed page is bundled, starts off, and its route and navigation become available together when switched on | [Registry tests](../../tests/unit/registry-contributions.test.ts), [browser checks](../../tests/e2e/printable-week.spec.ts) |
| Owner changes the switch on another device while the bookmark is open in the background | Returning to the bookmark refreshes both the page and its navigation entry from the saved choice | [Two-session browser check](../../tests/e2e/printable-week.spec.ts) |
| Example explicitly enabled | Registered page loads without host-specific routing code or a server entry | Same-build browser checks |
| Release omits the example | The row and navigation entry are absent, bookmarks show the unavailable page, and the owner API rejects activation | Registry and omitted-build browser checks |
| Upgrade with an outstanding request | Retain the previous active state and offer to apply or withdraw the request | [Lifecycle tests](../../tests/integration/lifecycle.test.ts) |
| Independent and plan-based sessions, mixed sports and multiple sessions per day | Scheduled dates and explicit order retained; unscheduled/out-of-week entries excluded | [Projection tests](../../tests/unit/printable-week.test.ts) |
| Sunday/Monday weeks, DST or year boundary | Seven correct floating dates using the selected boundary | Projection and browser checks |
| Completion on a different date | Original planned date/values printed, no completion narrative or recorded metrics | Projection and browser checks |
| Intervals, repeat groups, lap-button steps and strength prescriptions | Full ordered prescription, targets and selected units | Formatting and browser checks |
| Notes excluded/included | All three supported note fields absent/present; completion notes always absent | Browser checks |
| Missing duration or known zero | “Duration not specified” for unknown; explicit zero for known zero | Formatting and browser checks |
| Empty week or refresh failure | Explicit empty week; failed refresh retains the last loaded week/date label and visible retry | Browser checks |
| Desktop/phone in either theme; print with long content | Wrapping screen preview, monochrome print with shell/controls omitted, no clipped prescription | Browser screenshots, generated A4 PDFs and visual inspection |

## Observed implementation

The [manifest](../../personal-plugins/printable-training-week/manifest.json) registers `/printable-training-week` and depends on Training’s public interface. The [projection](../../personal-plugins/printable-training-week/week.ts) uses its public `effectiveDate` helper and shared calendar arithmetic. The [page](../../personal-plugins/printable-training-week/client.tsx) consumes typed workspace props, public UI components and a plugin-local prescription renderer. The [stylesheet](../../personal-plugins/printable-training-week/printable-week.css) scopes print overrides to the mounted page; it does not alter other pages’ print layout after navigation. The print button calls the browser’s print dialog. No server entry, schema, migration or write operation is introduced.

Evidence: source and tests linked above. Actual results and limitations are recorded in the [task record](../plans/printable-training-week.md). Browser PDF generation checks layout, not a physical printer or every browser’s native print UI.

## Contracts and constraints

Use the existing [workspace and workout contracts](../../packages/contracts/src/domain.ts), [Training public date helpers](../../plugins/training/public/shared.ts) and [public UI](../../packages/ui/src/index.ts). Missing measurements are not inferred from intervals or completion. Notes are rendered with the shared safe Markdown component; interval notes remain plain text. Units are converted for display only. The plugin owns its print presentation and makes no training changes.

The host owns the durable activation setting. [ADR 029](../decisions/029-live-plugin-pages.md) records the change to the original build-time decision.

## Verification and release details

The [development guide](../development.md#printable-training-week-example) covers preview, upgrade and rollback. Version 1.1 uses host API 1.7. CI checks the installed page in both states and a build that omits its source. Backup and hosted upgrade checks retain their separate synthetic owner plugin. See the [activation verification record](../plans/live-plugin-pages.md).
