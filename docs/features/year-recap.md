# Feature: Your year recap

## Purpose and scope

At the end of the year the athlete wants one calm screen that says what the year was: how much, in which sports, on which days, and the best moments. **Your 2026** on the Calendar opens that screen, built only from what the application already stores: completed workouts, imported activities and races.

Outside scope: a recap of any other period, a choice of year, sharing or exporting the recap, hourly and weekday habits, heart rate zones, a manager to remove activities, settings, and the highest point of the year (no stored activity records an altitude maximum).

## Intended behavior

Specification status: draft. The pull request that ships it is where the owner reviews the screen and the choices below.

Requirement source: a contributor request for a recap like the yearly recap of a sports app, for this pull request; no issue exists yet.

- The Charts plugin adds **Your 2026** (using the recap year) to the `calendar-header` slot immediately left of **Add workout** on the title row. Desktop shows both labels on 40px buttons. Phones show a trophy and a plus with the same accessible names and 44px targets. The trophy opens a side sheet the width of two columns, as **Recent changes** does, with the year as a large title and the line `From 1 January to 11 December`.
- The button is shown only in December, for the current year to today, and in January, for the previous year to 31 December. From February to November there is no button. This is the simplest rule that fits a recap of a year: it is wanted when the year is ending or just ended. The date is the athlete's today in the profile time zone.
- Counting follows the Calendar [weekly summary](training-workspace.md): an activity that a workout links to counts once, a manually logged completed workout counts on its performed date with the elevation gain entered on its completion, and an imported activity of a sport that could not be identified counts under **Other**. A session without a duration, distance or elevation adds nothing to that total; a total with no known value reads zero.
- A line under the title gives a scale for the climbing: `1.4 times Everest in climbing` from 8,849 m (one Everest) up, `39% of Everest in climbing` below it, nothing under 1% or without climbing.
- Five tiles show **Activities**, **Active days** (days with at least one session), **Hours**, **Distance** and **Climbing**. Distance and climbing follow the profile units. Each tile shows its change against the same days of the previous year (1 January to the same date): `+9%` in green with an up arrow, `−3%` in orange with a down arrow, `No change` when it rounds to zero. A tile shows no change when the previous year has no session, or no known value for that measure.
- **By sport** has one row per sport, longest hours first: a colour bar of the hours (the bar of the first row is full), the hours, then the distance, the climbing and the number of sessions where known. Running, cycling, hiking, swimming and fitness equipment have their own colour; every other sport is gray. The sport name is always written.
- **Every day** is a heatmap of the year from 1 January to the last day: columns are weeks, rows run Monday to Sunday, months are labelled above. A day without a session is the empty cell; a day with sessions is level 1 to 4, from the day's share among the active days: the share of active days with less time, in quarters (the lightest quarter is level 1, the heaviest level 4, equal days share a level). A day whose sessions have no duration is level 1. Each cell has the date and the time as its tooltip, and a sentence under the map says `Active on 142 days. Busiest day: 4h 20m on 14 June.` The map scrolls sideways on a phone and opens at the last active day. A single tap selects the day before scrolling its date and duration into view below the map. Keyboard focus reveals the same readout. Up and Down move a day, Left and Right move a week, and Home and End select the first and last days. A session without a measured duration shows **duration unknown**.
- **Highlights** shows up to five cards, each only when it exists: **Longest run** (distance), **Longest outing** (duration), **Biggest climb**, **Record week** (hours of the week from Monday, with its sessions) and **Longest streak** (at least two days in a row with a session). On a tie the earlier day wins.
- **Races** lists the races of the year up to the last day, by date, with the distance, climbing and time of the post-race review when it is finished. A finished review uses the [official result](race-results.md) first, then eligible review clocks or watch duration. A race without a finished review reads `No result recorded`. The section is absent without a race. [Race history](race-history.md) shares the finish and elapsed time rules. Owner-entered clocks can supply the finish time without a recording.
- A year with no session shows **Nothing recorded in 2026 yet** instead of the sections. A failed request shows an error and **Try again**.
- A footnote says that totals add up the sessions that recorded each measure, and which days the changes compare.

## Acceptance scenarios

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| Today is in December, in January, from February to November | Button for the current year to today; for the previous year to 31 December; no button | [Unit tests](../../tests/unit/charts-year-recap-figures.test.ts), [browser tests](../../tests/e2e/year-recap.spec.ts) |
| Activities, a manual workout and a workout linked to an activity | Counted once each, on the right date and sport | [Unit tests](../../tests/unit/charts-year-recap.test.ts) |
| Session without duration, distance or elevation; no known value at all | Left out of that total; zero in the tile | Unit tests |
| Previous year has sessions; none; none known for one measure | Change shown; no change shown; no change shown for that tile | Unit and browser tests |
| Up, down and equal against the previous year | `+n%` in green, `−n%` in orange, `No change` | Unit and browser tests |
| Elevation of 1.4 Everest, half an Everest, under 1%, none | `1.4 times Everest in climbing`, `50% of Everest in climbing`, no line, no line | Unit tests |
| Several sessions in one day; days of different length; ties | Seconds added per day; levels by share of active days; equal days share a level | Unit and browser tests |
| Longest run, outing, climb, record week, streak; ties; none | The earlier day wins; a card only when it exists; streak needs two days | Unit and browser tests |
| Finished review, stopped race, race without review, race of another year | Result shown; `No result recorded`; `No result recorded`; not listed | Unit and [integration tests](../../tests/integration/charts-year-recap.test.ts) |
| Records of other years and after the last day | Only the two years up to the last day are read | Integration tests |
| Last day outside the year; empty year | Request refused; zeros and empty lists | Integration and browser tests |
| Phone width | No horizontal scroll of the page; the heatmap scrolls inside its own region | Browser tests |

## Observed implementation

`charts.year-recap` (POST `/api/plugins/charts/year-recap`) takes `{ year, lastDay }` and returns the totals, the totals of the same days of the previous year, the sports, the active days with their level, the highlights and the races. It reads in one read-only transaction: the workouts selected by date from 1 January of the previous year to the last day, the activities of that range, all events and all race reviews. It adds no table and stores nothing. Evidence: [operation](../../plugins/charts/year-recap.ts), [server entry](../../plugins/charts/server.ts), [sheet](../../plugins/charts/year-recap-body.tsx), [heatmap](../../plugins/charts/year-heatmap.tsx).

Limits: weeks run Monday to Sunday whatever the week start preference, so the record week and the heatmap rows do not follow **Settings**. Imperial units convert distance and climbing; the Everest scale stays in metres.

## Contracts and constraints

- Contract: [`charts.year-recap`](../../packages/contracts/src/charts.ts) and the [generated reference](../reference/contracts.json).
- Architecture: the sheet is a `calendar-header` contribution of the Charts plugin, so the Calendar imports nothing from it. [Plugins](plugins.md)
- The sheet reuses the shared side sheet. Every icon is decorative, the heatmap is a labelled scroll region reachable by keyboard, the numbers use tabular figures, and nothing relies on colour alone: the change has an arrow and a sign, the sport has its name. [Design system](../../DESIGN.md)

## Verification and release details

[Development and verification guide](../development.md)

Charts 2.4.0 adds a slot and an operation and no migration or stored data change. Upgrade through the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) or [local update](../development.md#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record Charts `2.4.0` in the stored composition. Until it is recorded, the web readiness check returns 503 and the worker does not start. Reload open browser tabs to use the matching request schema.
