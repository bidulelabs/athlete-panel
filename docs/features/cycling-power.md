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
6. The curve answers at a duration where it is pointed at, not at a handful of presets. Pointing at the drawing marks the nearest point it draws, names its watts and its duration on the drawing itself, and states below it whether that figure was measured or extrapolated. Focusing the plot and using the arrow keys walks the same points, so the exact watts are reachable without a pointer. There is no duration picker and no values table.
7. A reading taken by touch outlives the finger that made it. A touch pointer leaves the drawing as soon as it lifts, so only a pointer that can hover clears a reading by leaving; a tap holds its reading until the next tap, until focus leaves the plot, or until the period changes, which is a different curve. Without this the phone, where the duration picker and the values table no longer exist, could not read exact watts at all.
8. An extrapolated reading carries its range, called a planning range and not a confidence interval, in those words.
9. The two figures of the model say what they mean where they stand: critical power as the power long efforts settle at, in plain words and never as FTP, and the work capacity above it as the work spendable above that before easing off, with how long that lasts at 50 and at 100 W over it.
10. The empty state waits for the server. Before the first answer the section draws nothing; "no power curve" is what the answer `null` means, not what a pending read looks like.
11. Below three cycling rides with power in the period, or with no effort in the fitting window, the page says what is missing instead of producing a figure.
12. The section never writes `ftpWatts`, and it says that critical power is not FTP. It does read the profile FTP in one place only: where the fit is refused for want of a maximal effort, the shared model stands the typed FTP in for critical power and marks the model `profile-ftp`, and the page then says the figures came from the profile rather than from a fit, names the reason the fit was refused, and labels the reference line **Profile FTP** instead of **CP**. Withholding the FTP here while [cycling race pacing](cycling-race-pacing.md) passes it would make the two surfaces disagree about the same athlete from the same tables.

Assumptions of this implementation, not stated by the requirement source:

- The page reads the period already chosen at the top of the Charts page, rather than carrying a lookback of its own. The mock-up draws a separate **12 months / All history** toggle; the existing **Period** control answers the same question and already covers 4, 12 and 52 weeks, the season, plan phases and custom dates, so a second control was not added. The profile states the dates it read.
- The curve is drawn as hand-written SVG rather than through the chart library the other four sections use. A measured/extrapolated split, a reference line and a logarithmic axis are simpler to state directly, and the drawing answers at every point it draws.
- The duration pills, the answer panel and the **View values** table that shipped with the first version were removed at the owner's instruction: reading the curve itself answers the same question at every drawn duration instead of at seven, and the table repeated those seven rows. The readout under the plot, which a screen reader is given through a polite live region, and the plot's own description are what carry the numbers in text.
- The mock-up's tooltip affordances on the opaque terms (CP, W′) are answered by the sentence under each figure rather than by a tooltip: the owner asked for the terms to be explained, and an explanation nobody has to hover for is the shorter path. No external reference is linked — a public page could not be verified as stable from here, and a dead link explains nothing.
- The extra pill for a planned race's own duration, drawn in the mock-up, is not implemented. It belongs with the race, not with this section.

## Acceptance scenarios — required when intended behavior is known

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| Three cycling rides with power in the period | One fitted model, read from the stored tables | [Integration](../../tests/integration/cycling-power.test.ts) "reads the athlete's own rides and fits one model" |
| One ride with power | No model; the page asks for two more rides | [Integration](../../tests/integration/cycling-power.test.ts) and [unit](../../tests/unit/cycling-power-curve.test.ts) |
| A run recorded with power | Left out: the curve is cycling power only | [Integration](../../tests/integration/cycling-power.test.ts) "reads cycling only" |
| A ride outside the chosen period | Left out of the curve | [Integration](../../tests/integration/cycling-power.test.ts) "leaves the rides outside the chosen period out" |
| The plugin is off | No **Cycling power** tab, no section and no operation; the four other sections are untouched | [Registry contributions](../../tests/unit/registry-contributions.test.ts) |
| The drawn curve | Decades evenly spaced; measured points drawn as measured; the line continues to 24 h as dashed extrapolation from the last measured point | [Unit](../../tests/unit/cycling-power-curve.test.ts) "the drawn curve" |
| A point of the curve inside the table | Read as measured, with its own watts and duration | [Unit](../../tests/unit/cycling-power-curve.test.ts) "gives the exact watts in words" |
| A point past the table | Read as extrapolated, with its planning range | [Unit](../../tests/unit/cycling-power-curve.test.ts) and [power model unit tests](../../tests/unit/power-model.test.ts) |
| A tap on the curve, on a touchscreen | The reading stays after the finger lifts, and goes when the period changes | [Browser](../../tests/e2e/charts.spec.ts) "a tap on the power curve keeps its reading after the finger lifts" |
| The first read of a period, still in flight | Nothing is drawn; the empty state waits for the answer | [Client gate](../../plugins/cycling-power/client.tsx), reviewed against [the Charts section's own gate](../../plugins/charts/client.tsx) |
| A place asked about on the axis | The nearest drawn point answers, including past either end | [Unit](../../tests/unit/cycling-power-curve.test.ts) "answers with the point nearest the place" |
| Each drawn point | Carries its own duration and watts, each duration once | [Unit](../../tests/unit/cycling-power-curve.test.ts) "carries the duration and the watts of every point" |
| The two model figures | Each says what the term means beside it | [Unit](../../tests/unit/cycling-power-curve.test.ts) "says what each of the two figures means" |
| Rides and confidence | Shown above the curve, before any watt | [Unit](../../tests/unit/cycling-power-curve.test.ts) "puts the rides and the confidence above the curve" |
| The range of an extrapolated reading | Described as a planning range, not a confidence interval | [Unit](../../tests/unit/cycling-power-curve.test.ts) "a planning range only where it extrapolates" |
| The model panel | Prints every sentence the model side attaches to it, the FTP one included, in two condensed facts | [Unit](../../tests/unit/cycling-power-curve.test.ts) "prints every sentence the model side attaches" and "in two sentences" |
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

Evidence: [unit tests](../../tests/unit/cycling-power-curve.test.ts), [integration tests](../../tests/integration/cycling-power.test.ts), [browser tests](../../tests/e2e/charts.spec.ts) for the tab, the section headings, the enlarged-text layout and the touch reading.
Limits: the section was looked at on an isolated build at desktop and phone widths in both themes, but on no real phone — the touch reading is exercised by an emulated touchscreen. The tests ride synthetic power that is constant by construction, so they check the plumbing and the labelling rather than the realism of a fitted curve.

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

`cycling-power` and `charts` are both optional: turning Cycling power off removes this section alone, and turning Charts off removes the page that hosts it. Accessibility: the measured and extrapolated parts of the curve differ in dash pattern and carry their own legend entries and labels, never colour alone; the figure has a text description listing every measured bucket; the reading under the plot is a polite live region, and the arrow keys read the same points as a pointer from the plot's own focusable scroller, so no figure on it depends on hovering. See the [design system](../../DESIGN.md).

## Verification and release details — conditional

[Development and verification guide](../development.md#verification)

Browser verification used two isolated synthetic builds, the merge base and this head, each seeded with `pnpm demo:seed` and then `pnpm seed:power-rides`. That second fixture is what the curve needs: the demo seed stores no power stream, so without it the section shows its missing-data state and there is nothing to read. The default 12-week period holds all three seeded rides and draws the curve; `?period=4` holds one, where the page says what is missing. Both states come from the same fixture, on the same athlete, so the two builds can be compared side by side.

Release records Cycling power 1.0.0, Charts 2.13.0 and host API 1.14.0. There is no SQL migration of its own: the tables come from [cycling race pacing](cycling-race-pacing.md). Run `pnpm db:migrate` before restarting web and worker together, so the stored composition records the new plugin and the new Charts version; the migration step applies other features' migrations, not one of this section's.
