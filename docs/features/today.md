# Feature: Today

## Purpose and scope

The athlete wants one screen that answers "how am I today?" with facts the application already computes: what is planned today, how last night's heart rate and sleep compare with their usual values, how the training load reads in words, and how far the next race is. Today gathers those facts. It computes none of them.

Outside scope: a readiness, recovery or form score, a ratio or balance figure, a verdict word such as "on track", notifications, reordering the pages, and making Today the start page. `/` still redirects to Calendar and the installed app still opens on Calendar; the maintainer decides later whether Today becomes the start page.

## Intended behavior

Specification status: draft. The pull request that ships it is where the owner reviews the page and the choices below.

Requirement source: [issue #413](https://github.com/bidulelabs/athlete-panel/issues/413). The rule against scores and verdicts comes from [PRODUCT.md](../../PRODUCT.md), [Charts](charts.md) and the [training workspace](training-workspace.md).

- **Today** is an optional built-in plugin with one page at `/today`. Its sidebar link comes right after Calendar. It loads the same three weeks of workouts as Calendar, around the current week.
- The page opens with one sentence made of the athlete's date and the number of workouts planned that day: `Wednesday 16 January: 2 workouts planned.`, `…: 1 workout planned.` or `…: no workout planned.` A rest day is not counted as a workout. The date is the athlete's today in the profile time zone. The sentence says nothing about how the athlete is doing.
- Under the sentence, the page renders the `dashboard` slot. Each plugin adds its own fact as a short section with a heading and one or two sentences. Today knows none of them. The sections follow the plugin order of the installed composition: Sleep, Next race, Overnight heart rate, Training load. A plugin that is switched off, absent from the build or without anything to say adds nothing, and the sections that remain keep working.
- **Overnight heart rate** (Charts) gives the sentence of the Charts page for each of **Resting heart rate** and **Heart rate variability (HRV)** at its default period of 12 weeks, for example `Last 7 nights average 55 ms, inside your usual range of 51 to 59 ms.` It keeps the Charts wording when there is too little history: `not enough measured nights for an average` and `not enough nights yet for a usual range`. A measure with no night in the 12 weeks is left out; with neither, it reads `No overnight data in the last 12 weeks.`
- **Training load** (Charts) gives the Charts sentence comparing the 7-day average with the 42-day average, for example `Last 7 days average 120 a day, above your 42-day average of 69.` Too few days read as on Charts (`there are not enough days yet for a 42-day average`). Without a resting and a maximum heart rate in the profile it asks for them, with **Open Settings** when the Athlete plugin is on. With no session in the 42 days it reads `No training recorded in the last 42 days.` It is an estimate; the Charts page keeps the caption that says so.
- **Sleep** (Health) gives the sentence of the Health page: `Last night 7h 12m, against a 30-night average of 7h 3m.` When last night has no record it reads `Last night not recorded. The 30-night average is 7h.` With no record in the 30 nights it reads `No sleep duration recorded in the last 30 nights.`
- **Next race** (Races) names the next race of the calendar, its date and the countdown of the Races page: `Winter 10 km, 4 February: 2 weeks to go.` On the day of the race it reads `Race day`. It adds nothing when no race is ahead.
- While a fact loads, its section shows a placeholder line. When its request fails, its section says so with **Try again** and the other sections stay.
- **Workouts** lists the workouts planned for today with the Calendar workout card, with the same sport, title, status and recorded values. Opening a card opens that workout on the Calendar. The list is absent when nothing is planned.
- Missing measurements stay unknown: no fact shows zero for a night, a day or a sleep that has no measure.

## Acceptance scenarios

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| Open **Today** with every plugin on | The sentence, four facts and the workouts, each with the wording of its own page | [Unit tests](../../tests/unit/today.test.ts), [browser tests](../../tests/e2e/today.spec.ts) |
| Charts, Health or Races is off | Its fact is absent, the other facts and the workouts stay | Browser tests |
| Nothing planned today | `no workout planned` and no **Workouts** section | Unit and browser tests |
| Two workouts planned, one rest day | The count leaves out the rest day; the rest day shows as a card | Unit tests |
| Fewer than 4 measured nights, fewer than 30 nights for the usual range | The Charts sentence that says what is missing | Unit tests |
| No night measured | `No overnight data in the last 12 weeks.` | Unit tests |
| Fewer than 24 days with a measured load | The Charts sentence that says there are not enough days for a 42-day average | Unit tests |
| No resting or maximum heart rate | A request for them, with **Open Settings** when Athlete is on | Unit and browser tests |
| No session in the 42 days | `No training recorded in the last 42 days.` | Unit tests |
| Last night recorded, not recorded, no night recorded | The Health sentence, the not-recorded sentence, `No sleep duration recorded in the last 30 nights.` | Unit tests |
| Race ahead, race today, no race ahead | Countdown in weeks or days, `Race day`, no section | Unit and browser tests |
| A fact request fails | Its section shows an error and **Try again**; the rest of the page stays | Browser tests |
| Open `/` or the installed app | Opens Calendar, as before | Browser tests |

## Observed implementation

Implementation is in the pull request that closes [issue #413](https://github.com/bidulelabs/athlete-panel/issues/413).

- [`plugins/today`](../../plugins/today) holds the page and the sentence. It depends on Calendar and Training and imports Calendar's new public client export, the workout card and the day's scheduled workouts, so the card is not copied. `apps/web/navigation.ts` gives `/today` the same workout scope as Calendar and the sidebar order.
- Charts 2.7.0 adds the `today-overnight-heart-rate` and `today-training-load` contributions. They ask the existing `charts.summary` operation for the `resting-heart-rate-hrv` template over 12 weeks and for the `estimated-training-load` template over the current week, and build the sentences with `nightState` and `loadSentence`.
- Health 1.4.0 adds the `today-sleep` contribution. It reads the last 30 nights with the history read of the Health page and builds the sentence with `sleepSentence`.
- Race analysis 1.28.0 adds the `today-next-race` contribution, built with `daysToRaceText`, the countdown of the Races page.
- Calendar 2.10.0 adds the public client export. No plugin adds a server entry, a migration or stored data.

Evidence: the files above and the tests linked in the scenarios.
Limits: the order of the facts follows the composition, not a ranking. Each fact reads its own data, so Today makes one workspace read, two Charts summary requests and one Health history read.

## Discrepancies and open questions

- Expected behavior and source: [issue #413](https://github.com/bidulelabs/athlete-panel/issues/413) says up to three facts and lists four sources.
- Observed behavior and evidence: every source is a fact, so four show when all four plugins are on.
- Impact: none on behavior; a fifth source later would show a fifth fact.
- Resolution: decision needed from the maintainer whether to cap the facts or to leave the number to the plugins.

## Contracts and constraints

- Architecture: Today renders the `dashboard` slot declared by the [plugin SDK](../../packages/plugin-sdk/src/index.ts); no host code knows a fact. Cross-plugin imports follow the [public boundaries](../decisions/008-public-plugin-boundaries.md): Today imports only from Calendar, a mandatory dependency, and reaches Charts, Health and Races through the slot. [Plugins](plugins.md)
- A fact keeps the wording of the page that owns it, so a sentence on Today and the same sentence on its page cannot disagree.
- Every section has a heading, no colour carries a meaning and nothing relies on hover. [Design system](../../DESIGN.md)

## Verification and release details

[Development and verification guide](../development.md)

Today 1.0.0, Calendar 2.10.0, Charts 2.7.0, Health 1.4.0 and Race analysis 1.28.0 add no migration or stored data. Upgrade through the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) or [local update](../development.md#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the plugin versions in the stored composition. Reload open browser tabs afterwards.
