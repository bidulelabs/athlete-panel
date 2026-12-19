# Feature: Fact lines in the sidebar and the account menu

## Purpose and scope

The sidebar lists page names only. The facts that answer "what is next?" sit on other pages: today's session on the Calendar, the countdown on Races, last night's sleep on Health, the proposals waiting on the Agent workspace. This feature shows one short fact under the entry of the page that owns it, and puts the privacy line, the theme switch and Sign out behind an account menu so the sidebar footer takes one row.

Outside scope: the bottom bar on phones (it needs the five entries of issue #423, which waits for the owner), any count or badge beyond the existing Agent workspace dot, a fact for Charts, Training plans, Activities and Settings, and the session banner at the top of the Calendar (#422).

## Intended behavior

Specification status: draft. The pull request that ships it is where the owner reviews the lines, their wording and the choice of slot below.

Requirement source: issue #424, "Show a fact line under each sidebar entry, an account menu and a bottom bar on phones", for the fact lines and the account menu. The issue asks which mechanism a plugin uses to contribute its line; this specification answers with a slot and labels that answer a proposal until the owner accepts it.

- A fact is one short plain statement, worded as its page words it. It carries no score, no verdict and no colour about how the athlete is doing. It is written in the faint text style under the entry name, at most two lines. When there is nothing to say, no line is shown and the entry looks as before.
- Each line comes from the plugin that owns the page, so a disabled plugin shows no line. A plugin that owns several sidebar entries shows its line under the first one.
- Calendar: `Today: <title>, <duration>` for one planned workout today, `Today: 2 workouts, 1h 30m` for several. The duration is left out when any of today's workouts has none. Rest days add nothing.
- Races: `<race title>: <countdown>`, such as `Synthetic ultra: 16 weeks to go`, for the next race from today, with the countdown worded as the race countdown words it.
- Health: `Last night 7h 20m`, only when a sleep duration is recorded for today.
- Garmin import: `Garmin synced today at 07:42`, or `on 9 January 2030 at 07:42` for an older sync, only after a first sync. The line is under the Garmin import entry, where its own page opens, and not under Settings.
- Agent workspace: `2 proposals waiting` (`1 proposal waiting`), next to the existing dot. The host writes this line because the navigation frame already owns the pending count and the dot; the existing screen reader description of the link is unchanged.
- No line is shown while the workspace is disconnected, the Agent workspace line included, so private titles, race names, measurements and the proposal count leave the sidebar when the Calendar switches to its saved offline view, and stay gone when that view expires or is removed. The dot and the screen reader description of the Agent workspace link are not facts and stay as they were.
- The name of a link stays its page title. The line is its description, so a screen reader reads the name and then the fact. The Agent workspace line is hidden from assistive technology because the existing description already says it.
- Facts come from the workspace data the page already loaded for weeks that include today, and keep coming from the latest such data while the athlete browses other weeks, so browsing adds no request. When the page opens on weeks that did not include today (for example the Calendar address names another month), the workspace makes one extra read of today, only when an enabled plugin contributes a line. A failed read shows no lines. Browsing other weeks does not refresh a line: a save made there shows in the sidebar once the athlete is back on weeks that include today, or after a reload.
- The sidebar footer is one row: the avatar, the owner's name and **Private instance**, named for assistive technology as **Account menu** followed by those words. It opens an account menu above it with **Your server. Your data.**, the theme switch and **Sign out**. Choosing the theme switch closes the menu. **Sign out** is disabled offline, as before. Escape closes the menu and returns focus to the row. On a phone the menu opens in the navigation sheet and the top bar keeps its theme button.

## Acceptance scenarios

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| One planned workout today, several, one without a duration, a rest day only, none | `Today: Tempo, 1h`, `Today: 2 workouts, 1h 30m`, the line without the duration, no line, no line | [Unit tests](../../tests/unit/navigation-facts.test.ts) |
| A race today or later, only past races, none | The nearest one with its countdown; no line; no line | Unit tests |
| Sleep recorded today, only for another day, none | `Last night 7h 20m`; no line; no line | Unit tests |
| Garmin synced today, on an earlier day, never | `today at`, `on <date> at`, no line | Unit tests |
| Several pages of one plugin | The fact appears once, under the plugin's first entry | Unit tests |
| Facts present in the sidebar | The link name is the page title; the fact is its description; the Agent workspace line is not read twice | Unit and [browser tests](../../tests/e2e/sidebar-facts.spec.ts) |
| Weeks that include today, then browsing to another week; the Calendar opened on a month away from today | The facts come from the loaded data and stay while browsing, with no extra read; one read of today feeds them | Browser tests |
| The connection drops with a proposal waiting, then the offline access deadline passes | No fact line, the Agent workspace line included, from the moment the workspace is disconnected, also after the saved view expires | [Offline browser test](../../tests/e2e/offline-calendar.spec.ts) |
| The read of today fails | No fact line; the Calendar stays usable | Browser tests |
| Nothing recorded or planned | No fact line anywhere | Browser tests |
| Open the account row, choose the theme, press Escape | The menu content is absent until opened; the theme changes and the menu closes; Escape returns focus to the row | Browser tests, desktop and phone |
| Sign out from the menu | The saved offline view loses its private content, as before | [Offline browser test](../../tests/e2e/offline-calendar.spec.ts) |

## Observed implementation

Host API 1.10 adds the `navigation-fact` slot kind. A plugin declares one in its manifest and exports a component under that slot id; the workspace renders it inside the link of the plugin's first sidebar entry, passing the loaded workspace state, or a read of today when no loaded weeks included it, as `data`. [Navigation frame](../../packages/ui/src/workspace-frame.tsx), [workspace](../../packages/ui/src/workspace.tsx), [today read](../../packages/ui/src/use-today-state.ts)

Calendar 2.11.0, Race analysis 1.29.0, Health 1.4.0 and Garmin 2.8.0 each contribute one slot component and a small function that writes the sentence. The Garmin component reads the last sync from the workspace envelope, which every read already carries. The host holds no training rule: it only places what a plugin returns. [Calendar](../../plugins/calendar/todays-workouts-fact.ts), [Races](../../plugins/race-analysis/next-race-fact.ts), [Health](../../plugins/health/last-night-fact.ts), [Garmin](../../plugins/garmin/last-sync-fact.ts)

## Discrepancies and open questions

- The issue words some entries as Season, Progress, Assistant and Settings. The current sidebar names them Races, Health, Agent workspace and Garmin import, and Settings has no fact because the Garmin sync belongs to the Garmin import page. Proposed: keep today's names. The names change with #423.
- Proposed, awaiting the owner: a slot rather than a host-owned list, because a slot already respects disabled plugins and keeps the host free of training rules.

## Contracts and constraints

- Public contract: the slot kind in [the plugin SDK](../../packages/plugin-sdk/src/index.ts) and the [generated reference](../reference/contracts.json). [Plugins](plugins.md)
- A fact never shows data the page itself does not show, adds no stored data and no operation, and needs no migration.
- Design: [fact lines and the account menu](../../DESIGN.md). [Shared interface](shared-ui.md)

## Verification and release details

[Development and verification guide](../development.md)

Host API 1.10.0 and Calendar 2.11.0, Race analysis 1.29.0, Health 1.4.0 and Garmin 2.8.0 add a slot and no migration or stored data change. Upgrade through the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) or [local update](../development.md#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the four versions in the stored composition. Until they are recorded, the web readiness check returns 503 and the worker does not start. Reload open browser tabs to use the matching slots.
