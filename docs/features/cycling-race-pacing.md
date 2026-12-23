# Feature: Cycling race pacing

## Purpose and scope — required

A cycling race is paced in watts, not in minutes per kilometre. This feature gives the owner a power target for each section of an uploaded course, the time each section should take, and the finish time those targets imply — all derived from power the owner has actually recorded, never from a generic table.

It covers: the **Pacing** tab of a cycling race, the per-race bike setup it needs, the four pacing objectives, and the storage of recorded power the plan reads. It also introduces `cycling` as a third race type beside `trail` and `road`.

Outside scope: weather and wind of any kind; exporting the plan to a bike computer; comparing the plan with the ride actually done; cornering or braking guidance; writing to the FTP in the athlete profile; nutrition and aid stations, which the existing race preparation tabs already own. The first three are [issue 464](https://github.com/bidulelabs/athlete-panel/issues/464).

## Intended behavior — required

Specification status: draft
Requirement source: [Issue 462](https://github.com/bidulelabs/athlete-panel/issues/462) and the owner's instruction of 2026-12-22 to implement it. The issue fixes the user-visible shape: power targets per course section, the mean-maximal prerequisite, a per-race setup copied forward, and that every constant is an assumption. Everything below that the issue does not state is labelled as an implementation assumption.

1. A race whose type is `cycling` shows a **Pacing** tab beside **Course**. A trail or road race does not, and the pacing operations refuse a race that is not a cycling race.
2. The plan needs a complete course: a GPX upload with full elevation coverage and no large GPS gaps. Until then the tab says which of those is missing.
3. The plan needs the owner's own recorded power: at least three cycling rides with power in the last 365 days, and among them efforts between 2 and 20 minutes that were ridden hard enough for a critical-power fit to stand on. A fit landing outside its stated bounds is refused rather than pulled back to one, because steady riding produces exactly that shape; the tab then says the efforts read as steady riding and asks for a hard one. Until then it says how many more rides are needed and does not plan.
4. The owner enters total mass, CdA and drivetrain loss for the race. Before anything is saved, the setup of the most recently updated other cycling race is offered, and failing that stated defaults (80 kg, 0.32 m², 2.5%); the screen says which of the three it is showing.
5. The owner chooses an objective: comfortable, recommended, fastest sustainable, or a time to arrive by. A time to arrive by is required when that objective is chosen.
6. Each section of the plan shows a power range, a speed, a duration with its own range, and the arrival time at its end. A descent carries no power target once gravity alone reaches the speed the plan descends at; a gentler descent keeps a target like a rolling flat, so the planned speed does not step at the −2% boundary.
7. The speed a descent is planned at comes from the athlete's own recorded rides: the speed they hold on four fifths of the metres they descend, per one-point gradient band, from a bounded window of recent routes that carry timestamps. Gradients between measured bands are read across them; past the steepest band measured the figure is held rather than extended. A gradient with less than 2 km of recorded descending behind it falls back to the stated 55 km/h assumption, and the plan says which of the two it used.
8. A section's time is summed over the gradients the section actually holds, read from the 25 m elevation profile, not solved once from its net gradient. Merging or splitting sections therefore does not change the finish time. A section is labelled climb, descent, flat, or **rolling** where at least a fifth of it climbs and a fifth descends; its power target is the mean over the metres pedalled, so the coasted dips in rolling ground do not pull it below what the rises need.
9. Where the critical-power fit is refused and the athlete profile carries an FTP, the plan is built from it instead: critical power equal to the stated FTP, work capacity assumed at 20 kJ, and the model marked as seeded rather than measured. The plan names the FTP as the source, states both figures as assumptions, reports "Your FTP · typed, not measured" where it would otherwise count rides, widens its planning range, and keeps saying what single effort would replace it. A profile with no FTP still yields no plan. Recorded in [ADR 057](../decisions/057-critical-power-from-profile-ftp.md).
10. The plan never asks for more power, averaged over the ride, than the athlete has actually averaged over a ride of that length, where they have ridden that length at all. The cap and the finish time are settled together, since each moves the other, and the plan names the figure it is held to. Where no ride reaches the distance there is no cap, and the plan says the target rests on the assumed fade instead.
11. A cycling race's finish time comes from its pacing plan everywhere it is shown — Course, Preparation, Race day, nutrition and the scenarios — and never from a fit on past running efforts, which a cycling race cannot have. The two figures a watts plan does not fit, climbing cost and slowdown, are left out rather than shown as zero.
12. A cycling course with no saved terrain starts at level 2 rather than the trail default of 3. A saved terrain is kept whatever the default becomes.
13. The plan states its range as a planning range, never a confidence interval, between ±15% and ±50%.
14. The plan names, on the screen that shows it: the critical power and work capacity it used and how many rides they came from; that terrain level is being read as a rolling-resistance class; the air density and that weather is not applied; the descent rule; the climb-versus-flat split and the other product assumptions; the owner's own setup entries as entries, not measurements; whether the decline in sustainable power was measured or assumed; whether the course is longer than anything recorded; and how many past rides, if any, the plan was replayed against.
15. Saving the setup bumps the course revision and refuses a draft saved against a revision that has moved on.

Assumptions of this implementation, not stated by the requirement source: the 20 kJ work capacity assumed under a seeded critical power, the objective shares (0.68 / 0.78 / 0.88 of fade-adjusted critical power), the climb +6% and flat −4% split, the terrain-to-rolling-resistance mapping, the 7-minute work-capacity recovery constant, the 25% work-capacity reserve, the 55 km/h descent fallback where no descending has been measured, the 2 km of evidence a gradient band needs and the 85th percentile taken as the speed held, the ±2% grade boundaries between flat, climb and descent, and the 2%-an-hour assumed fade. Each is recorded in [ADR 056](../decisions/056-cycling-pacing-model.md) and repeated on screen.

## Acceptance scenarios — required when intended behavior is known

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| A cycling race with a course and three rides with power | A plan with a power range per non-descent section, a finish time and its planning range | [Integration](../../tests/integration/cycling-pacing.test.ts) "plans a cycling race in watts" |
| A trail race | `pacing` refuses with `not_a_cycling_race` | [Integration](../../tests/integration/cycling-pacing.test.ts) "refuses a race that is not a cycling race" |
| One ride with power | No plan; the screen asks for two more rides | [Integration](../../tests/integration/cycling-pacing.test.ts) "asks for more rides with power" |
| No course uploaded | No plan; the screen asks for a GPX course | [Unit](../../tests/unit/cycling-pacing.test.ts) and [integration](../../tests/integration/cycling-pacing.test.ts) |
| A course with partial elevation | No plan; the screen asks for a complete elevation profile | [Unit](../../tests/unit/cycling-pacing.test.ts) "refuses a course whose elevation is only partly known" |
| A descent where gravity alone reaches the speed the rider descends at | `targetWatts` is null and the speed is that figure | [Unit](../../tests/unit/cycling-pacing.test.ts) "coasts once gravity alone reaches the speed the plan descends at" |
| Three rides whose routes descend −8% at 40 km/h | The plan descends −8% at 40 km/h and names the three rides | [Integration](../../tests/integration/cycling-pacing.test.ts) "reads the descending speed out of the athlete's own routes" |
| The same course after riding the descents at 35 km/h, then at 70 | The cautious reading finishes later | [Integration](../../tests/integration/cycling-pacing.test.ts) "plans a cautious descender slower than a fast one" |
| Routes with elevation but no timestamps | Nothing measured, 55 km/h assumed, and the plan says so | [Integration](../../tests/integration/cycling-pacing.test.ts) "says the speed is assumed when the routes carry no times" |
| A gradient band with under 2 km of descending behind it | Left out rather than used | [Unit](../../tests/unit/descent-speed.test.ts) "leaves out a band with too little behind it" |
| A descent four fifths at 62 km/h and a fifth crawling a village | Above 55 km/h: the village does not become the descending speed | [Unit](../../tests/unit/descent-speed.test.ts) "takes a high percentile" |
| A window spanning a ten-minute stop | Dropped, not ridden through | [Unit](../../tests/unit/descent-speed.test.ts) "drops a window that spans a stop" |
| A gradient steeper than the steepest band measured | The steepest measured speed, not an extension of it | [Unit](../../tests/unit/descent-speed.test.ts) "holds the steepest measured speed" |
| Three steady rides, nothing ridden hard, and a 260 W profile FTP | A plan from 260 W, marked seeded, saying the figures are not measured | [Integration](../../tests/integration/cycling-pacing.test.ts) "plans from the typed FTP" |
| The same rides with no FTP in the profile | No plan, and the reason names the missing effort | [Integration](../../tests/integration/cycling-pacing.test.ts) "withholds the plan when the profile carries no FTP either" |
| A plan built on a typed FTP | A materially wider planning range than a measured one | [Integration](../../tests/integration/cycling-pacing.test.ts) "states a wider planning range" |
| One ride with power and an FTP in the profile | Still no plan: the fallback answers a refused fit, not an absence of riding | [Unit](../../tests/unit/power-model.test.ts) "does not stand in where there are too few rides" |
| A fit that succeeded, with an FTP also in the profile | The fit is used and the FTP ignored | [Unit](../../tests/unit/power-model.test.ts) "leaves a fit that succeeded alone" |
| A long course for a rider whose longest rides were easy | The plan is held to what they have averaged for that long, and says so | [Unit](../../tests/unit/cycling-pacing.test.ts) "holds the plan to the most the rider has actually averaged" |
| The same course for a rider who has held more than the plan asks | No cap applied | [Unit](../../tests/unit/cycling-pacing.test.ts) "does not hold back a plan already inside what the rider has held" |
| A course longer than any ride with power | No cap, and the plan says the target rests on the assumed fade | [Unit](../../tests/unit/cycling-pacing.test.ts) "says plainly that nothing holds the target" |
| A newly uploaded cycling course | Terrain 2, where a trail course is 3 | [Integration](../../tests/integration/cycling-pacing.test.ts) "starts a cycling course at terrain 2" |
| A terrain the owner saved | Kept, whatever the default became | [Integration](../../tests/integration/cycling-pacing.test.ts) "keeps a terrain the owner saved" |
| A cycling race's finish outside Pacing | The plan's own finish, with its range and each section's time | [Unit](../../tests/unit/pacing-view.test.ts) "comes from the pacing plan, not from past running efforts" |
| Climbing cost and slowdown for a cycling race | Null, so the rows are left out rather than read as zero | [Unit](../../tests/unit/pacing-view.test.ts) "leaves the two figures a watts plan does not fit as null" |
| A gentle descent just past −2% | A power target is kept, and the speed does not step down from −1.9% | [Unit](../../tests/unit/cycling-pacing.test.ts) "crosses the threshold without a step" and "never plans a steeper descent slower than a gentler one" |
| Best 2–20 minute efforts that read as steady riding | No plan; the screen asks for one effort ridden hard | [Unit](../../tests/unit/power-model.test.ts) "refuses steady riding, which fits a line with no work capacity under it" |
| A long ride that never pushed before its third hour | The fade stays assumed at 2%/h rather than being measured as none | [Unit](../../tests/unit/power-model.test.ts) "keeps the assumed fade when a long ride never pushed before its third hour" |
| The same 20 km of 600 m up and 600 m down, as one section, two, or four | One finish time, agreeing to the second | [Unit](../../tests/unit/cycling-pacing.test.ts) "gives one finish time however the same ground is cut into sections" |
| Ground where a fifth climbs and a fifth descends | Labelled `rolling`, not flat, with the net gradient still reported | [Unit](../../tests/unit/cycling-pacing.test.ts) "does not call ground flat when a fifth of it climbs and a fifth descends" |
| Rolling ground against flat ground of the same net gradient | The rolling course takes materially longer | [Unit](../../tests/unit/cycling-pacing.test.ts) "charges a rise inside rolling ground what a rise costs" |
| A rolling section's power target | The mean over the metres pedalled, above the plan's own average | [Unit](../../tests/unit/cycling-pacing.test.ts) "targets the watts held on the metres pedalled" |
| Objectives compared on one course | Comfortable is slower than recommended, which is slower than fastest | [Unit](../../tests/unit/cycling-pacing.test.ts) "orders the objectives" |
| A time to arrive by inside the fastest ride | The plan lands on that time | [Unit](../../tests/unit/cycling-pacing.test.ts) "finds the intensity that gets there" |
| A time to arrive by the work capacity cannot pay for | The plan is slower than asked and says it is the fastest ride it will stand behind | [Unit](../../tests/unit/cycling-pacing.test.ts) "refuses to promise a time" |
| Thinner evidence (low confidence, assumed fade, worse hold-out error) | A wider planning range, still capped at ±50% | [Unit](../../tests/unit/cycling-pacing.test.ts) "widens the range when the evidence is thinner" and "widens it for each piece of thin evidence on its own" |
| Past rides with both a route and power | The plan reports how many were replayed and the median error | [Integration](../../tests/integration/cycling-pacing.test.ts) "replays the rides that carry both a route and recorded power" |
| A past ride whose normalized power sits far above its average | Replayed from the average alone; the normalized figure changes nothing | [Integration](../../tests/integration/cycling-pacing.test.ts) "replays the watts delivered, so a normalized power far above them changes nothing" |
| A deleted ride, or a table derived by an older model version | Left out of the curve the plan reads | [Integration](../../tests/integration/cycling-pacing.test.ts) "leaves a deleted ride out of the curve it reads" and "leaves a table derived by an older model out" |
| A thirteen-hour recording handed to the store | Accepted and thinned, not turned away at the door | [Unit](../../tests/unit/power-curve.test.ts) "lets a thirteen-hour recording through the door it is thinned behind" |
| No past ride with both | The plan says it has not been checked against a ride actually done | [Integration](../../tests/integration/cycling-pacing.test.ts) "says plainly when no ride can check the plan" |
| The stored samples are deleted, the tables kept | The same plan is still produced | [Integration](../../tests/integration/cycling-pacing.test.ts) "reads only the stored tables" |
| A setup saved on one race, then a second race opened | The second race offers it, marked as coming from a previous race | [Integration](../../tests/integration/cycling-pacing.test.ts) "offers the setup of the previous race" |
| A setup saved against a stale revision | `STALE_REVISION` | [Integration](../../tests/integration/cycling-pacing.test.ts) "refuses a draft saved against a revision that has moved on" |
| A setup saved for a race with no course | Refused, asking for a course first | [Integration](../../tests/integration/cycling-pacing.test.ts) "refuses to save a plan for a race with no course" |

## Observed implementation — required

Implemented in this change, verified locally by the unit and integration tests listed above. Not verified in a running browser. The stored power samples have no reader here: the hold-out replays from the `averagePowerWatts` on the activity, and the samples are written for the per-section comparison of [issue 464](https://github.com/bidulelabs/athlete-panel/issues/464) part 3.

- Contracts: [`power.ts`](../../packages/contracts/src/power.ts) (durations, stream and curve schemas, the critical-power model, the profile and its prediction) and [`cycling-pacing.ts`](../../packages/contracts/src/cycling-pacing.ts) (bike setup, objectives, the plan and its sections, the settings input). `cycling` added to `raceTypes` in [`domain.ts`](../../packages/contracts/src/domain.ts).
- Recorded power, in Activity records: [`power-curve.ts`](../../plugins/activity-records/power-curve.ts) normalizes a stream and derives its mean-maximal tables; [`power-model.ts`](../../plugins/activity-records/power-model.ts) fits critical power, measures or assumes fade and predicts a power for a duration; [`power-repository.ts`](../../plugins/activity-records/power-repository.ts) stores and reads them; migration [`009-power.sql`](../../plugins/activity-records/migrations/009-power.sql).
- Descending speed: [`descent-speed.ts`](../../plugins/race-analysis/descent-speed.ts) measures it from route timestamps and answers a gradient; [`descent-profile.ts`](../../plugins/race-analysis/descent-profile.ts) reads the rides.
- Pacing, in Race analysis: [`pacing.ts`](../../plugins/race-analysis/pacing.ts) bins each section's gradients from the profile (`gradeBins`), labels it (`sectionLabel`), solves speed and rides the course; [`pacing-holdout.ts`](../../plugins/race-analysis/pacing-holdout.ts) replays past rides; [`pacing-repository.ts`](../../plugins/race-analysis/pacing-repository.ts) and migration [`003-cycling-pacing.sql`](../../plugins/race-analysis/migrations/003-cycling-pacing.sql) hold the per-race setup; [`pacing-service.ts`](../../plugins/race-analysis/pacing-service.ts) exposes the `pacing` read and the `pacing-settings` write; [`pacing-tab.tsx`](../../plugins/race-analysis/pacing-tab.tsx) and [`pacing-figure.tsx`](../../plugins/race-analysis/pacing-figure.tsx) present it.

Evidence: [unit tests](../../tests/unit/cycling-pacing.test.ts), [power curve unit tests](../../tests/unit/power-curve.test.ts), [power model unit tests](../../tests/unit/power-model.test.ts), [integration tests](../../tests/integration/cycling-pacing.test.ts).
Limits: no browser verification of the Pacing tab in either theme; no measurement of storage growth; the hold-out check was exercised only against synthetic rides whose power is constant by construction, so its median error reflects the fixture as much as the physics. A ride that carries no average power is skipped rather than replayed from its normalized power, which is a measure of effort and not of the watts delivered.

Two limits are the model's rather than the verification's, both raised in review and neither resolved here:

- **The descending speed is measured, but coarsely, and it stops where the evidence stops.** Each one-point gradient band needs 2 km of recorded descending, so a rider with few long descents in the window falls back to 55 km/h for those gradients. Past the steepest band measured the figure is held flat, which assumes nerve rather than gravity is the limit — true for most riders on most descents, and wrong for anyone who simply has not met a −15% road yet. It is a speed for a gradient, not for a corner: a technical descent and an open one at the same gradient are planned alike.
- **The duration dependence is still only the fade.** The objective shares are a share of critical power and know nothing of race length; what pulls a long day's target down is the assumed 2% an hour past the first hour, plus the durability cap where the athlete has ridden that long. For a rider who has never ridden the distance, nothing in the model holds the target to it — the plan says so, which is as far as the evidence goes. Settling what fraction is sustainable over eight hours needs long-event data this application does not have.
- **The durability cap can be too cautious.** It is the best the athlete has *averaged* over a ride of that length, which for someone whose only long ride was an easy tour is that tour's average. That is the right direction to be wrong in on a long race, it is named on screen, and one hard long ride raises it — but it is a floor read as a ceiling, and that is a real inversion.
- **A seeded model rests on two figures the athlete cannot check.** A typed FTP can be stale or aspirational and nothing in the application can tell, and the 20 kJ work capacity is a population figure that governs the work-capacity reserve — so a rider whose real capacity is far from it gets a plan that is too cautious or not cautious enough on repeated climbs. The wider range and the labelling are the whole of the mitigation. [Issue 477](https://github.com/bidulelabs/athlete-panel/issues/477) tracks the better answers.
- **The hold-out is partly checked against its own evidence.** The replay descends at the measured descending speed, and that speed was read from a window of rides the replay overlaps, so the median error understates how wrong the descending is. Measuring each ride's descending with that ride left out would remove it.
- **The work-capacity reserve is still sampled per section.** Section time is now summed over the gradients the section holds, so the finish time no longer follows the layout; the reserve is not, because it is carried forward using each section's time-weighted mean power. A hard rise inside rolling ground therefore depletes the reserve as its average rather than as the rise it is, and merging sections can still move the reserve a little where it can no longer move the time.

## Discrepancies and open questions — conditional

- Expected behavior and source: issue 462 states that second-by-second power arrives with the iGPSPORT connector of [issue 461](https://github.com/bidulelabs/athlete-panel/issues/461).
- Observed behavior and evidence: 461 defers power streams explicitly in its own "Follow-up, not this change" section, and its branch adds no stream storage.
- Impact: the prerequisite had no owner. This change takes it, in Activity records, where 461's text says a stream store belongs.
- Resolution: `savePowerStream` is the ingest interface. The iGPSPORT connector must call it; until it does, no recording reaches the store through the application, and the Pacing tab stays in its "record more rides with power" state on a real instance.

- Expected behavior and source: the work-capacity reserve is intended to keep a plan from spending the athlete's reserve before the finish.
- Observed behavior and evidence: for the comfortable, recommended and fastest objectives the intensity never puts the athlete above critical power on an ordinary course, so the reserve never binds; only an arrive-by objective reaches it ([unit tests](../../tests/unit/cycling-pacing.test.ts)).
- Impact: none today. The guard is correct but mostly inert.
- Resolution: left as is; noted so a later change to the objective shares does not assume the guard is already being exercised.

## Contracts and constraints — conditional

- Contract or entry point: [operations table](../../packages/contracts/src/operations.ts) — `race-analysis` → `pacing` (read-only) and `pacing-settings`.
- Architecture: [Race course analysis](../architecture.md#race-course-analysis).
- Rationale: [ADR 055](../decisions/055-recorded-power-streams.md) for the stored evidence, [ADR 056](../decisions/056-cycling-pacing-model.md) for the model.

Privacy: recorded power never leaves the instance and is not included in agent payloads; the plan reads a bounded 365-day window of cycling rides and never reads raw samples. Accessibility: descents are distinguished by a hatched band and a label, never by colour alone; rows meet the 44px touch target of the [design system](../../DESIGN.md).

## Verification and release details — conditional

[Development and verification guide](../development.md#verification)

Fixtures are generated in TypeScript ([`tests/fixtures/power.ts`](../../tests/fixtures/power.ts)); no `.fit` or `.gpx` file is committed. Release adds two SQL migrations (Activity records 2.13.0, Race analysis 1.33.0) and new pins in `instance/composition.json`; run `pnpm db:migrate` before restarting web and worker together.
