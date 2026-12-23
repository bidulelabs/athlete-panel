# Feature: Workspace navigation, facts and account menu

## Purpose and scope

Put daily decisions within reach on desktop and phone while preserving the complete planning, recording and review tools. The approved [Astra V2 navigation](https://github.com/bidulelabs/athlete-panel/issues/423#issuecomment-7864850177) and [account and phone design](https://github.com/bidulelabs/athlete-panel/issues/424#issuecomment-7864851521) supersede the original proposals. Both changes ship together. The page specifications still govern data, eligibility, filters, edits and recovery.

## Intended behavior

| Destination | Eligible pages in order | Context and shortcut |
| --- | --- | --- |
| Calendar | [Calendar](training-workspace.md) and Activities | Today's planned session title or workout count, with the total duration if every duration is known. Omit rest days. |
| Season | Training plans and Races | Nearest race today or later with the race page's countdown. Opens Races. |
| Progress | [Training](charts.md) and [Health & Recovery](health-history.md) | Last night's sleep when recorded for today, followed by the watch (`Last night 7h (Garmin)`) when Garmin and COROS both recorded sleep. Opens Health & Recovery. |
| Assistant | Agent workspace | Pending proposal count and the existing review dot. Opening the workspace never applies a proposal. |
| Settings | Directory with Plugins and Activity sources for Garmin import and Apple Health | Garmin's last sync, naming the provider, with today's time or the older date and time. Opens Garmin import. |

The first visible child opens from the destination. Hide empty groups. Show page links when a primary destination has two or more visible pages. Enabled pages without records remain reachable. Settings uses its directory for navigation. Both App status paths remain available. Other visible manifest pages, including Trainer and Printable training week, stay in the workspace list. Keep source selection and activation rules. An unavailable plugin route explains how to reach Plugins.

The Settings directory has no workspace tabs. **Plugins** follows **Activity sources** and opens the host page at `/plugins`. Its return link leads to `/settings` and restores focus to the Plugins row. **Activity sources** opens `/settings?tab=activity-sources` for adding and managing providers. The import pages at `/garmin` and `/apple-health` link back to Activity sources. The athlete editor keeps its own tabs, bookmarks and draft handling.

Desktop shows four primary links above Settings and the other tools. The phone bottom bar shows the same primary links with icons and persistent labels. Settings, tools and contextual shortcuts open from the phone avatar. At enlarged text sizes, the bar can grow to two rows. When a phone keyboard reduces the visible area, keep the focused field above the bar. Indicate both the active destination and the open subpage. No primary link is selected on Settings or standalone pages. A pending plugin change marks Settings and Plugins.

Keep page URLs, query parameters, fragments, history traversal, generated links and draft guards. Only the local Activities to Calendar switch retains the selected week on phones. Calendar, activity history, Training and health history each control their own date range. All 21 days remain in one scrollable Calendar.

Use a single short factual statement without a judgement. Omit unavailable information. Each plugin contributes once, for its first visible page, even when that page is a group's second or later child. A destination link can describe its own fact. Give a different page's shortcut its own link with the page name and fact description. Keep the Assistant link's existing status and announce the proposal count only once per link.

Reuse the latest loaded range covering today while browsing other weeks. A cold start outside that range permits one shared read for today when a visible provider needs it. A failed read leaves the links usable without plugin facts. A save outside today's range can take until a covering read or reload to refresh a fact. Hide facts, their links and descriptions immediately on disconnect. Preserve the host's proposal dot and accessible review status. Respect [offline Calendar](offline-calendar.md) expiry, removal and sign-out.

The account trigger names the athlete and identifies the deployment. The private account menu says **Your server. Your data.** The shared demo identifies itself and its sample data. The standalone offline reader identifies the saved Calendar as read-only on this device. Changing the theme closes the menu and saves the preference on the device. Escape returns focus to the trigger. An outside click dismisses the menu. Disable **Sign out** offline.

## Acceptance scenarios

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| Zero, one and multiple visible pages, including an extra plugin | No dead destinations or redundant tabs. Other tools retain their links. | [Resolution tests](../../tests/unit/workspace-navigation.test.ts) |
| Direct links, reload, Back and Forward, disabling and re-enabling providers | Page and group stay selected. A disabled workspace offers Plugins. Navigation makes no training edit. | [Browser tests](../../tests/e2e/workspace-groups.spec.ts) |
| Open Settings by keyboard, follow Plugins and return | Five directory links, Plugins last with any pending change announced. Back and Forward restore focus. Import pages lead back to Activity sources. | [Navigation tests](../../tests/e2e/workspace-groups.spec.ts) and [source selection tests](../../tests/e2e/onboarding.spec.ts) |
| Rest only, several workouts, missing durations, past races, missing sleep or an older sync | Facts agree with their source pages and distinguish missing values from zero. | [Fact tests](../../tests/unit/navigation-facts.test.ts) |
| Browse weeks, open a dated link or lose the connection | No extra read while browsing. At most one shared fallback. No disconnected facts. | [Shortcut and account tests](../../tests/e2e/sidebar-facts.spec.ts) |
| Review pending proposals and then disconnect | Keep the waiting status, remove the private visible line and preserve the saved Calendar rules. | [Waiting indicator](../../tests/e2e/agent-waiting-dot.spec.ts) and [offline tests](../../tests/e2e/offline-calendar.spec.ts) |
| Phone with enlarged text, keyboard or safe area | Allow the bar to grow, keep 44px targets and scroll to the last day, last table row and inspector actions. | [Phone navigation](../../tests/e2e/workspace-groups.spec.ts), [charts](../../tests/e2e/charts.spec.ts) and physical device review |
| Move between Calendar and Activities or switch health ranges | Retain the local Calendar week and independent history dates. | [Activities](../../tests/e2e/activities-date-range.spec.ts) and [health](../../tests/e2e/health-history.spec.ts) |

## Observed implementation

The [workspace](../../packages/ui/src/workspace.tsx) filters manifest pages and supplies the existing [today cache](../../packages/ui/src/use-today-state.ts). The [group resolver](../../packages/ui/src/workspace-groups.ts) orders those pages and adds Plugins. The [frame](../../packages/ui/src/workspace-frame.tsx) renders the navigation and account popover and measures the phone bar. It consumes the existing optional `navigation-fact` slot. The host already owns the proposal count.

Calendar 2.12.0, Race analysis 1.30.0, Health 1.5.0 and Garmin 2.8.0 each contribute one slot component and a small function that writes the sentence. The Garmin component reads the last sync from the workspace envelope, which every read already carries. The host holds no training rule: it only places what a plugin returns. [Calendar](../../plugins/calendar/todays-workouts-fact.ts), [Races](../../plugins/race-analysis/next-race-fact.ts), [Health](../../plugins/health/last-night-fact.ts), [Garmin](../../plugins/garmin/last-sync-fact.ts)

## Discrepancies and open questions

The mockups abbreviate some lists and measurements. Preserve complete plugin pages, the three-week Calendar and all chart tables. The existing desktop sleep fact remains visible when available. No new privacy preference or stored state is introduced.

## Contracts and constraints

- Public contract: the slot kind in [the plugin SDK](../../packages/plugin-sdk/src/index.ts) and the [generated reference](../reference/contracts.json). [Plugins](plugins.md)
- A fact never shows data the page itself does not show, adds no stored data and no operation, and needs no migration.
- Design: [fact lines and the account menu](../../DESIGN.md). [Shared interface](shared-ui.md)

## Verification and release details

Follow the [verification guide](../development.md#verification) to run the desktop and phone scenarios above.

Host API 1.10.0 and Calendar 2.12.0, Race analysis 1.30.0, Health 1.5.0 and Garmin 2.8.0 add a slot and no migration or stored data change. Upgrade through the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) or [local update](../development.md#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the four versions in the stored composition. Until they are recorded, the web readiness check returns 503 and the worker does not start. Reload open browser tabs to use the matching slots.
