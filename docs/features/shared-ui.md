# Feature: Shared shadcn interface

## Purpose and scope

Give the private application consistent, accessible controls while retaining its compact training notebook identity. This covers login, navigation, onboarding, all bundled plugin pages and editors, and explicitly enabled personal extensions. Orange accents, graphite/light themes, native date entry, compact desktop calendar and phone session lists remain.

Backend APIs, training rules, stored preferences, public training DTOs and database migrations are outside this change.

## Intended behavior

Specification status: approved.
Requirement source: the owner's 2026-10-26 instruction, “PLEASE IMPLEMENT THIS PLAN: Shorter week summaries and full shadcn UI migration,” including app-wide migration and the verification matrix. The approval is recorded in the [execution record](../plans/mvp-execution.md#shared-shadcn-ui-and-shorter-week-summaries); no durable conversation URL is available.

Radix-backed shadcn source belongs in `packages/ui`, exported through `@athlete-panel/ui`. Plugins compose it with domain layouts and retain training logic. Existing `Modal`, `Field`, `AddButton` and `SubmitButton` imports remain compatible. The app supplies one tooltip/confirmation provider. Semantic UI tokens use a `--ui-` prefix and map to the existing `data-theme` palette without redefining the domain accent or muted tokens.

Controls retain labels, validation, native form submission and pending/error states. Native Select and date inputs retain native behavior. Dialogs and mobile Sheets provide accessible titles, modal focus containment, one-layer Escape dismissal, outside dismissal where permitted, scroll locking and return focus. In a dialog taller than the screen, the form's Save and Cancel row sticks to the bottom edge, so it stays in view while the fields scroll, and a field focused by keyboard scrolls clear of it. A save error shown in such a dialog scrolls into view the same way, so a failed save from the top of the form is not left unexplained. A dialog form can tell the shared Modal whether it holds unsaved changes; Escape and a tap outside then ask “Discard your changes?” through the shared confirmation, Cancel keeps the dialog open, and the dialog’s own Cancel and close buttons close it at once. A dialog can also refuse Escape and a tap outside while its save is in flight, and an open prompt is withdrawn if the dialog closes or is replaced before it is answered. The shared confirmation takes an optional abort signal that withdraws only the request it was given, so another question that took its place stays open, and an answer that arrives after the dialog was removed is ignored. [Discard prompt browser tests](../../tests/e2e/modal-discard.spec.ts) cover both. The workout and completion editors use these safeguards. A day chooser releases focus before its replacement editor opens. Closing the editor returns focus to the day’s Add control or the header action that opened it. Onboarding can specify its step heading as the initial focus target. Destructive confirmations use AlertDialog and require an explicit action.

Workspace links and browser Back and Forward ask before leaving an edited workout, completion, plan, note, event, injury, profile, nutrition or race preparation draft. Cancelling keeps both ends of the history intact, including on browsers without a Navigation API index. A draft being saved blocks workspace navigation even when a second draft is open. Leaving the document uses the browser's own unsaved-changes warning when supported. Settings keeps in-progress profile and nutrition forms across tab changes. [Navigation tests](../../tests/e2e/draft-navigation.spec.ts) and [keyboard and draft tests](../../tests/e2e/workspace-ux.spec.ts) cover these paths.

The 2026-10-29 training-plan refinement adds a plan-dialog → workout-Sheet → editor stack. The compatibility Modal handles Escape for the focused dialog and prevents the document-level listener from closing a parent during a layer transition. If focus falls to the document body after a backdrop click, Radix still dismisses the top layer with Escape, including dialogs that disable backdrop dismissal. Owner confirmations retain their own Escape handling. Focus containment, outside dismissal and focus restoration remain in the shared Radix components. [Plan browser tests](../../tests/e2e/plans.spec.ts) exercise this stack and failed drafts; [onboarding browser tests](../../tests/e2e/onboarding.spec.ts) cover the backdrop/focus fallback in both themes.

The workout inspector stays alongside the calendar at 1536px and above and becomes a Sheet below that width. Editor components live above the responsive panel mounting boundary. Mode changes wait while an editor is open, preserving draft, stale-save recovery and pending saves. Phone navigation uses a Sheet with a visible close action and returns focus to its opener.

The workspace shell opens directly into each page's content, without a repeated "Private training workspace" label, its divider or an always-visible Refresh button. Desktop navigation and the phone's brand, navigation and theme bar remain available. The sidebar footer is one row that opens an account menu with the privacy line, the theme switch and **Sign out**, and a plugin can show one fact line under its entry ([sidebar fact lines](sidebar-facts.md)). A short script in the page head applies the theme saved on the device before the first paint, on every page including login and the offline Calendar page; a device with nothing saved, or whose storage cannot be read, stays dark. The first Tab stop on every page is **Skip to main content**, which appears on focus, moves focus to the page content without changing the address, and lets the next Tab reach the page's own controls. The navigation link of the open page carries `aria-current="page"`, and the Plugins dot has a text description ("A plugin change is waiting") that leaves the link's name unchanged. Saved data still reloads after successful mutations and through existing page polling/date navigation. Workspace load failures retain **Try again**, the last loaded data when available, and any unsaved drafts; retrying reloads stored workspace data without starting a Garmin import. Provider imports are explicit Garmin-page actions.

Stale-save responses and uncertain saves (network failure or an unreadable response) offer **Reload saved data** inside the owning form's error message, including modal editors. The action only reads the workspace, preserves the open draft and its original revision, and never repeats the mutation. It is disabled while loading and reports success or a retryable read failure in the same form. Reloading does not dismiss the original save error or imply that an uncertain save succeeded; the owner reviews the stored result before saving again.

Pages with tabs (**Races**, **Settings**) put the tab in the address with `?tab=<name>` through `useTabInAddress`. The plain address and an unknown tab open Course on Races or the Settings list on Settings. Each Settings detail has its own tab address, and choosing a tab replaces the current history entry instead of adding one, so Back leaves the page.

Each page sets the browser tab title to its sidebar name followed by **· Athlete Panel** (**Plugins** included). The server sets it from the plugin manifests when the address loads, and the workspace updates it when the owner changes page without reloading. An address that is not a page, and sign-in, keep **Athlete Panel · Your training workspace**.

Every date with a time is written by `dateTimeLabel` as the day, the short month, the year and a 24 hour time (**5 Dec 2026, 15:24**), in English whatever the browser language. It shows the time in the zone the screen already used: the profile zone where the screen has it, the browser's zone otherwise. Counts and measures use a comma for thousands (**8,000 steps**) the same way. The Garmin sentence **Last synced today at 14:05**, the access expiry on the permission receipt and the activity start time (which also names the zone) keep their own forms.

The weekly summary's two independent disclosures and factual metrics are specified in [training workspace](training-workspace.md#richer-weekly-summaries).

### Shared history panel

The owner requested shared history extraction into PR #107 on 2026-11-11. `HistorySheet` owns the common panel used by Agent Bridge's Change history and Training's Recent changes: trigger/open state, fixed title and close button, the caller-supplied description, an optional fixed notice, the scrolling body, responsive layout and dismissal/focus behavior. Callers supply their title, final description, trigger, open callback and record content. The panel renders that description unchanged and knows neither the history query limit nor whether older records exist. Both consumers describe recent changes without inferring truncation from the returned count. Undo failures use the fixed notice area below the header, remaining visible while late entries are reviewed. An optional class scopes plugin width and typography.

The confirmation provider exposes its pending state internally to the panel, so Escape and outside interactions cannot close the underlying Sheet during an owner confirmation. The panel does not inspect the document for alert dialogs. If a confirmation backdrop click leaves focus on the body, the Sheet delegates Escape cancellation to the confirmation provider and stays open. Cancel/Escape restores focus within the still-open history; normal dismissal returns focus to its trigger. Opening invokes the plugin callback to clear prior errors without resetting a pending operation.

Training retains on-demand exact-record loading, local timestamps and its undo operation. Agent Bridge retains summary rows and its own undo operation. The shared panel performs no requests, interprets no training records, and changes no persisted or runtime contract. [Shared history browser tests](../../tests/e2e/history-sheet.spec.ts) cover both consumers, caller descriptions at different list sizes, undo failures while scrolled to a late entry, nested outside/Escape behavior, focus and desktop/phone layouts in both themes; existing plugin suites cover details, errors and undo.

### Shared Markdown rendering

The owner-approved 2026-10-30 Markdown refinement adds `MarkdownContent({ source, className? })` and `markdownToPlainText(source)` to the public `@athlete-panel/ui` exports. The shared UI package owns the browser-safe renderer, parser-derived excerpts, URL policy and scoped theme typography; Training, Athlete and Calendar own field selection and composition. The component uses pinned `react-markdown`, `remark-gfm` and `remark-breaks` dependencies, with `unified`/`remark-parse` for excerpts. No rich-text editor or preview interaction is introduced. See [field scope and safety behavior](training-workspace.md#markdown-descriptions-and-notes).

The same package owns Markdown failure isolation: caught parsing/excerpt errors, an iterative 64-level tree preflight before recursive rendering, escaped plain-source fallbacks, and a field-local client error boundary reset by source changes. The preflight runs for server and client rendering; a React boundary alone cannot protect server rendering. Fallback typography preserves line breaks and wraps long source text. No plugin needs a separate recovery implementation or a new public API. A line that opens with more than 64 list or quote markers is refused before the parser runs (thematic breaks and fenced code are not counted), so a pathological note falls back at once instead of after seconds of parsing.

## Acceptance scenarios

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| Markdown fields, cards and editors | Safe read-only formatting, noninteractive excerpts, original source on edit and no page overflow | [Markdown scenarios](../../tests/e2e/markdown.spec.ts), [renderer tests](../../tests/unit/markdown.test.ts) |
| Any app page in either theme | Shared controls retain labels/actions and the existing palette; no horizontal page overflow | [Shared UI browser coverage](../../tests/e2e/shared-ui.spec.ts) and representative screenshots |
| Login, any page or the offline Calendar page opened with a saved theme that differs from the system theme | The saved theme is on the page before any script bundle runs; nothing saved stays dark | [First-paint browser test](../../tests/e2e/theme-first-paint.spec.ts), [script tests](../../tests/unit/theme-script.test.ts) |
| Tab from the top of any page, then Enter on the first stop | **Skip to main content** shows, focus moves into the page content, the address is unchanged and the next Tab reaches a control of the page | [Skip link browser test](../../tests/e2e/skip-link.spec.ts), [navigation tests](../../tests/unit/workspace-navigation.test.ts) |
| Open a page, then another, from the navigation | Only the link of the open page has `aria-current="page"` | Same browser and unit tests |
| Open dialog, nested editor or confirmation | Correct focus entry/return; Escape closes one layer; background cannot receive modal focus | [Inspector tests](../../tests/e2e/workout-inspector.spec.ts), shared UI and onboarding suites |
| Resize with a draft editor open | Draft remains; inspector mode changes after closing the editor | Inspector browser test |
| Failed or stale save | Draft remains recoverable; no duplicate mutation or overwrite | [Conflict tests](../../tests/e2e/edit-conflicts.spec.ts), calendar-card and workspace suites |
| Database or schema failure while opening a page | Error page with **Try again**; only a missing or expired session goes to sign-in | [Workspace page tests](../../tests/unit/workspace-page.test.ts) |
| Metric hover/focus/tap | Explanation appears independently; Escape/outside dismissal works; no training write | [Weekly tests](../../tests/e2e/weekly-summary.spec.ts) |
| 320, 390, 768, 1060, 1280, 1440px | All five metrics remain available; complete groups wrap; values remain readable | Weekly theme/width matrix including imperial values and open inspector |
| Open a page by address, or change page from the sidebar | The tab title is the page name followed by **· Athlete Panel** | [Title unit tests](../../tests/unit/workspace-page.test.ts), [identity browser test](../../tests/e2e/product-identity.spec.ts) |
| Tab named in the address of Races or Settings, then a reload | The tab stays open; the first tab drops the parameter; an unknown tab opens the first | [Tab address tests](../../tests/e2e/tab-in-address.spec.ts), [unit tests](../../tests/unit/tab-in-address.test.ts) |
| Agent proposal and Garmin forms | Scope acknowledgement, review, validation and fixture behavior remain intact | Existing full browser suite against isolated synthetic storage |

## Observed implementation

Source was generated with shadcn CLI **4.22.1**, `radix-nova`, then adapted in [shared component source](../../packages/ui/src/components), [theme mapping](../../packages/ui/src/styles/shadcn.css) and [compatibility wrappers](../../packages/ui/src/primitives.tsx). [Web configuration](../../apps/web/components.json), [UI configuration](../../packages/ui/components.json) and package exports establish monorepo ownership. Package versions and their transitive resolutions are recorded in the pnpm lockfile.

The `chart` component (Recharts 3.10.1) is not exported from the package root, so only pages that open a chart load Recharts. Its dark colours are generated under `[data-theme='dark']` instead of the shadcn `.dark` class. [Charts](charts.md) is its first consumer.

The [provider](../../packages/ui/src/provider.tsx) supplies tooltip timing and owner confirmation. Feature calculations and backend operations remain in their original plugins. Individual actual checks, screenshot review and release limits are maintained in the execution record; source inspection alone is not runtime evidence.

## Contracts and constraints

This extends the shared React component interface, without changing the runtime training contract or database schema. The [architecture](../architecture.md) defines ownership and [ADR 007](../decisions/007-shared-shadcn-ui.md) records the component-library choice. Generated UI source is locally maintained and updates require review rather than wholesale overwrite.

## Verification and release details

Follow [development and verification](../development.md). Rollback uses the preceding code and matching lockfile, followed by rebuild/restart; no database rollback is required for this UI migration. Deployment to a real private server remains separate from local verification.

Release images and matched-source backups include PRODUCT.md, DESIGN.md and the durable `.impeccable/design.json` sidecar. Local design-tool configuration is excluded from that explicit source allowlist.
