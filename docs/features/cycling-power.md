# Feature: Cycling power

## Purpose and scope — required

The athlete's own engine, shown as it is: the mean-maximal power curve from the shortest effort recorded out to 24 hours, how much riding it is built on, the critical-power model fitted to it, and — for a duration the athlete picks — the power they can hold, with its range and an honest label saying whether that answer was measured or extrapolated.

It covers the **Cycling power** plugin: the section it contributes to the Charts page and the `cycling-power` → `summary` operation behind it.

Outside scope: any second table, fitting routine or set of constants — the model is the one in Activity Records, shared with [cycling race pacing](cycling-race-pacing.md); replaying past plans against races actually ridden and tracking the error over time (a feature of its own); writing anything to the athlete profile, `ftpWatts` included (it is read, never written); running power, swimming, and any curve that is not cycling power; training prescription of any kind. A curve of running power would be a plugin of its own, reading its own tables, not a mode of this one.

## Intended behavior — required

Specification status: draft
Requirement source: [Issue 463](https://github.com/bidulelabs/athlete-panel/issues/463), including its mock-up canvas and the owner's comment settling the duration selector on preset pills, and the owner's later instruction to give cycling power a plugin of its own under the name **Cycling power**. The issue fixes what the section shows and who owns the model. Anything below that neither states is labelled as an implementation assumption.

1. Cycling power is a plugin of its own. It owns the reading, the presentation and the section; the Charts page owns the period control, the shortcut bar and the section frame. Turning the plugin off removes the tab, the section and its operation and leaves the four other sections of the page untouched; an instance that wants power on the run and not on the bike simply does not install it.
2. The section is the fifth of the Charts page, beside **Volume**, **Load**, **HR & HRV** and **Zones**, under **Progress › Training**, and its tab reads **Cycling power**. It is not a new route, and not part of the **Zones** tab, which is weekly time in heart-rate zones.
3. What the curve is built on sits above the curve, not in a footnote: the cycling rides analysed in the period, how many carried a power meter, and the confidence in the curve.
4. The curve is drawn on a logarithmic duration axis. The part read from the stored mean-maximal tables is drawn as measured; past the longest effort in the table the line continues to 24 hours as the model, drawn dashed, inside its own band, and labelled.
5. The critical-power model is shown with the fitting window (2–20 minutes) and the bounds (critical power 50–600 W, work capacity 5–40 kJ) named on screen, together with how far the table reaches and whether the decline past the first hour was measured or assumed.
6. The prediction offers preset durations — 5 min, 20 min, 1 h, 3 h, 6 h, 12 h, 24 h — and for the one chosen shows the power, its range, and a badge reading **Measured** or **Extrapolated** with the reason beside it. An extrapolated answer carries a wider range.
7. The range is called a planning range, not a confidence interval, in those words.
8. Below three cycling rides with power in the period, or with no effort in the fitting window, the page says what is missing instead of producing a figure.
9. The section never writes `ftpWatts`, and it says that critical power is not FTP. It does read the profile FTP in one place only: where the fit is refused for want of a maximal effort, the shared model stands the typed FTP in for critical power and marks the model `profile-ftp`, and the page then says the figures came from the profile rather than from a fit, names the reason the fit was refused, and labels the reference line **Profile FTP** instead of **CP**. Withholding the FTP here while [cycling race pacing](cycling-race-pacing.md) passes it would make the two surfaces disagree about the same athlete from the same tables.

Assumptions of this implementation, not stated by the requirement source:

- The page reads the period already chosen at the top of the Charts page, rather than carrying a lookback of its own. The mock-up draws a separate **12 months / All history** toggle; the existing **Period** control answers the same question and already covers 4, 12 and 52 weeks, the season, plan phases and custom dates, so a second control was not added. The profile states the dates it read.
- The curve is drawn as hand-written SVG rather than through the chart library the other four sections use. A measured/extrapolated split, a reference line and a logarithmic axis are simpler to state directly, and the **View values** table carries the same numbers.
- The tooltip affordances drawn on each opaque term in the mock-up (mean-max, CP, W′) are not implemented: the copy for them was never written. The terms are instead explained in the sentences under the figures.
- The extra pill for a planned race's own duration, drawn in the mock-up, is not implemented. It belongs with the race, not with this page.

## Acceptance scenarios — required when intended behavior is known

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| Three cycling rides with power in the period | One fitted model, read from the stored tables | [Integration](../../tests/integration/cycling-power.test.ts) "reads the athlete's own rides and fits one model" |
| One ride with power | No model; the page asks for two more rides | [Integration](../../tests/integration/cycling-power.test.ts) and [unit](../../tests/unit/cycling-power-curve.test.ts) |
| A run recorded with power | Left out: the curve is cycling power only | [Integration](../../tests/integration/cycling-power.test.ts) "reads cycling only" |
| A ride outside the chosen period | Left out of the curve | [Integration](../../tests/integration/cycling-power.test.ts) "leaves the rides outside the chosen period out" |
| The plugin is off | No **Cycling power** tab, no section and no operation; the four other sections are untouched | [Registry contributions](../../tests/unit/registry-contributions.test.ts) |
| The drawn curve | Decades evenly spaced; measured points drawn as measured; the line continues to 24 h as dashed extrapolation from the last measured point | [Unit](../../tests/unit/cycling-power-curve.test.ts) "the drawn curve" |
| A duration in the table | The answer is labelled **Measured** | [Unit](../../tests/unit/cycling-power-curve.test.ts) "labels the answer measured or extrapolated" |
| A duration past the table | The answer is labelled **Extrapolated**, with a wider range and the reason | [Unit](../../tests/unit/cycling-power-curve.test.ts) and [power model unit tests](../../tests/unit/power-model.test.ts) |
| Rides and confidence | Shown above the curve, before any watt | [Unit](../../tests/unit/cycling-power-curve.test.ts) "puts the rides and the confidence above the curve" |
| The range | Described as a planning range, not a confidence interval | [Unit](../../tests/unit/cycling-power-curve.test.ts) "calls the range a planning range" |
| The model panel | Prints every sentence the model side attaches to it, the FTP one included | [Unit](../../tests/unit/cycling-power-curve.test.ts) "prints every sentence the model side attaches" |
| The part past the longest measured effort | Drawn from the model at even steps along the axis, within a few watts of the duration answers | [Unit](../../tests/unit/cycling-power-curve.test.ts) "stays within a few watts of the model it is drawn from" |
| Three steady rides, no effort ridden to the limit, no profile FTP | No model; the page says the efforts read as steady riding | [Integration](../../tests/integration/cycling-power.test.ts) "refuses the fit rather than reading steady riding as a maximal effort" |
| The same rides with an FTP in the profile | A model marked `profile-ftp`, shown as coming from the profile rather than a fit, with the refusal still on screen | [Integration](../../tests/integration/cycling-power.test.ts) "stands the typed FTP in for the fit" and [unit](../../tests/unit/cycling-power-curve.test.ts) "never calls an FTP-seeded model a fit" |
| One of those rides ridden hard, with an FTP still in the profile | The fit comes from the rides; nothing leans on the FTP | [Integration](../../tests/integration/cycling-power.test.ts) "fits from the rides themselves once one of them was ridden hard" |
| A typed FTP well above every measured bucket | Its reference line, its label and the dashed curve all stay inside the drawing | [Unit](../../tests/unit/cycling-power-curve.test.ts) "keeps a typed FTP standing well above the rides inside the drawing" |
| No ride with power | The server states what is missing and names no source: which plugins record watts is read on the client, from the envelope it already carries | [Unit](../../tests/unit/power-model.test.ts) "states what is missing without naming a source it cannot check" and [integration](../../tests/integration/cycling-power.test.ts) "names no source of its own, whichever of them the instance has turned off" |
| No ride with power, a source of watts installed and on | The page names the sources this instance actually has — a ride recorded with **Trainer**, a ride imported from an **iGPSPORT** head unit — and only those | [Unit](../../tests/unit/power-model.test.ts) "names only the recording sources this instance actually has" and [integration](../../tests/integration/cycling-power.test.ts) "draws a curve from rides recorded through Trainer" |
| No ride with power, neither source on | The page says nothing in this instance records any, instead of naming a source the owner does not have | [Unit](../../tests/unit/power-model.test.ts) "says plainly that nothing records power where neither source is on" |
| The plot on a phone | Keeps its drawn height in a scroller a keyboard can reach, rather than shrinking the labels to a sliver | [Unit](../../tests/unit/cycling-power-curve.test.ts) "sits in a scroller that a keyboard can reach" |

## Observed implementation — required

Implemented in this change, verified locally by the tests listed above. Not verified in a running browser.

- Plugin: [`plugins/cycling-power/manifest.json`](../../plugins/cycling-power/manifest.json) declares an optional plugin with a client, a server and one `charts-section` slot titled **Cycling power**, depending on Activity Records, Athlete, Charts and Training. Host API 1.13 adds that slot kind; the Charts page renders every contributed section in its own frame and lists it in the shortcut bar from the slot's title, so the host shell still needs no feature import.
- Contract: [`cycling-power.ts`](../../packages/contracts/src/cycling-power.ts) holds the operation's input and its `profile` result; the profile schema itself is [`power.ts`](../../packages/contracts/src/power.ts), shared with pacing. `power-curve` and `powerProfile` left [`charts.ts`](../../packages/contracts/src/charts.ts) with the section.
- Server: [`plugins/cycling-power/server.ts`](../../plugins/cycling-power/server.ts) reads the mean-maximal tables of the period through `readPowerCurves` and fits the model with `powerProfileFrom`, both from Activity Records' public server entry, and passes the profile FTP from Athlete's `historicalProfile` for the refused-fit case alone. It fits nothing of its own.
- Presentation: [`power-curve.ts`](../../plugins/cycling-power/power-curve.ts) turns the profile into plain geometry and sentences; [`power-curve-figure.tsx`](../../plugins/cycling-power/power-curve-figure.tsx) draws it, reusing `predictPower` and `sustainableWatts` from Activity Records' shared entry so a prediction in this section and a target in a pacing plan can never disagree. It draws in the same frame as the rest of the page through `ChartFigure`, which Charts now exports from [`public/client.ts`](../../plugins/charts/public/client.ts).

Evidence: [unit tests](../../tests/unit/cycling-power-curve.test.ts), [integration tests](../../tests/integration/cycling-power.test.ts).
Limits: no browser verification, in either theme or at phone width — the phone handling is a width rule and a scroller asserted in a test, not something that has been looked at on a phone; the tests exercise synthetic rides whose power is constant by construction, so they check the plumbing and the labelling rather than the realism of a fitted curve.

## Discrepancies and open questions — conditional

- Expected behavior and source: the [Charts specification](charts.md) listed "pace or power curves" as outside its scope.
- Observed behavior and evidence: this change adds a power curve as a fifth section of that page, at the owner's instruction in issue 463.
- Impact: the Charts specification is now the four earlier questions plus this one.
- Resolution: the Charts specification is updated in this change to name the fifth section and link here.

- Expected behavior and source: issue 461 brings the second-by-second power in.
- Observed behavior and evidence: it defers power streams; [cycling race pacing](cycling-race-pacing.md) took the store, [Trainer](trainer-control.md) recordings were its first production writer, and the [iGPSPORT](activity-track-charts.md) import is the first to write one with a distance beside the watts.
- Impact: on a real instance this page fills itself in from trainer rides and from imported iGPSPORT rides. A ride imported from Garmin or Apple Health still carries no stream, so an owner who records outdoors on another provider sees the "record more rides with power" state.
- Resolution: the remaining importers belong to issue 461.

## Contracts and constraints — conditional

- Contract or entry point: [operations table](../../packages/contracts/src/operations.ts) — `cycling-power` → `summary`.
- Architecture: [Race course analysis](../architecture.md#race-course-analysis) for the ownership split.
- Rationale: [ADR 062](../decisions/062-recorded-power-streams.md) for the stored evidence, [ADR 063](../decisions/063-cycling-pacing-model.md) for the model, [ADR 061](../decisions/061-critical-power-from-profile-ftp.md) for standing a typed FTP in for a refused fit.

`cycling-power` and `charts` are both optional: turning Cycling power off removes this section alone, and turning Charts off removes the page that hosts it. Accessibility: the measured and extrapolated parts of the curve differ in dash pattern and carry their own legend entries and labels, never colour alone; the figure has a text description; the duration pills meet the 44px touch target of the [design system](../../DESIGN.md); the same numbers are in **View values**.

## Verification and release details — conditional

[Development and verification guide](../development.md#verification)

Browser verification used two isolated synthetic builds, the merge base and this head, each seeded with `pnpm demo:seed` and then `pnpm seed:power-rides`. That second fixture is what the committed capture recipe in `docs/images/469-charts-power/` depends on: the demo seed stores no power stream, so without it the **Power** section shows its missing-data state and the curve cannot be photographed. The recipe's `after` and `interaction` scenes read the default 12-week period, where all three rides fall and the curve is drawn; its `empty` scene reads `?period=4`, where only one does and the page says what is missing. Both states are reached from the same fixture, on the same athlete.

Release records Cycling power 1.0.0, Charts 2.12.0 and host API 1.13.0. There is no SQL migration of its own: the tables come from [cycling race pacing](cycling-race-pacing.md). Run `pnpm db:migrate` before restarting web and worker together, so the stored composition records the new plugin and the new Charts version; the migration step applies other features' migrations, not one of this section's.
