# Feature: Cycling race pacing

## Purpose and scope — required

A cycling race is paced in watts, not in minutes per kilometre. This feature gives the owner a power target for each section of an uploaded course, the time each section should take, and the finish time those targets imply — all derived from power the owner has actually recorded, never from a generic table.

It covers: the **Pacing** tab of a cycling race, the per-race bike setup it needs, the four pacing objectives, and the storage of recorded power the plan reads. It also introduces `cycling` as a third race type beside `trail` and `road`.

Outside scope: weather and wind of any kind; exporting the plan to a bike computer; comparing the plan with the ride actually done; cornering, braking or descending guidance; any reading or writing of the FTP in the athlete profile; nutrition and aid stations, which the existing race preparation tabs already own. The first three are [issue 464](https://github.com/bidulelabs/athlete-panel/issues/464).

## Intended behavior — required

Specification status: draft
Requirement source: [Issue 462](https://github.com/bidulelabs/athlete-panel/issues/462) and the owner's instruction of 2026-12-22 to implement it. The issue fixes the user-visible shape: power targets per course section, the mean-maximal prerequisite, a per-race setup copied forward, and that every constant is an assumption. Everything below that the issue does not state is labelled as an implementation assumption.

1. A race whose type is `cycling` shows a **Pacing** tab beside **Course**. A trail or road race does not, and the pacing operations refuse a race that is not a cycling race.
2. The plan needs a complete course: a GPX upload with full elevation coverage and no large GPS gaps. Until then the tab says which of those is missing.
3. The plan needs the owner's own recorded power: at least three cycling rides with power in the last 365 days, and among them an effort between 2 and 20 minutes. Until then the tab says how many more rides are needed and does not plan.
4. The owner enters total mass, CdA and drivetrain loss for the race. Before anything is saved, the setup of the most recently updated other cycling race is offered, and failing that stated defaults (80 kg, 0.32 m², 2.5%); the screen says which of the three it is showing.
5. The owner chooses an objective: comfortable, recommended, fastest sustainable, or a time to arrive by. A time to arrive by is required when that objective is chosen.
6. Each section of the plan shows a power range, a speed, a duration with its own range, and the arrival time at its end. A descent carries no power target at all.
7. The plan states its range as a planning range, never a confidence interval, between ±15% and ±50%.
8. The plan names, on the screen that shows it: the critical power and work capacity it used and how many rides they came from; that terrain level is being read as a rolling-resistance class; the air density and that weather is not applied; the descent rule; the climb-versus-flat split and the other product assumptions; the owner's own setup entries as entries, not measurements; whether the decline in sustainable power was measured or assumed; whether the course is longer than anything recorded; and how many past rides, if any, the plan was replayed against.
9. Saving the setup bumps the course revision and refuses a draft saved against a revision that has moved on.

Assumptions of this implementation, not stated by the requirement source: the objective shares (0.68 / 0.78 / 0.88 of fade-adjusted critical power), the climb +6% and flat −4% split, the terrain-to-rolling-resistance mapping, the 7-minute work-capacity recovery constant, the 25% work-capacity reserve, the 55 km/h descent cap, the ±2% grade boundaries between flat, climb and descent, and the 2%-an-hour assumed fade. Each is recorded in [ADR 056](../decisions/056-cycling-pacing-model.md) and repeated on screen.

## Acceptance scenarios — required when intended behavior is known

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| A cycling race with a course and three rides with power | A plan with a power range per non-descent section, a finish time and its planning range | [Integration](../../tests/integration/cycling-pacing.test.ts) "plans a cycling race in watts" |
| A trail race | `pacing` refuses with `not_a_cycling_race` | [Integration](../../tests/integration/cycling-pacing.test.ts) "refuses a race that is not a cycling race" |
| One ride with power | No plan; the screen asks for two more rides | [Integration](../../tests/integration/cycling-pacing.test.ts) "asks for more rides with power" |
| No course uploaded | No plan; the screen asks for a GPX course | [Unit](../../tests/unit/cycling-pacing.test.ts) and [integration](../../tests/integration/cycling-pacing.test.ts) |
| A course with partial elevation | No plan; the screen asks for a complete elevation profile | [Unit](../../tests/unit/cycling-pacing.test.ts) "refuses a course whose elevation is only partly known" |
| A section steeper than −2% | `targetWatts` is null and the speed is at or below 55 km/h | [Unit](../../tests/unit/cycling-pacing.test.ts) "carries no power target down a descent" |
| Objectives compared on one course | Comfortable is slower than recommended, which is slower than fastest | [Unit](../../tests/unit/cycling-pacing.test.ts) "orders the objectives" |
| A time to arrive by inside the fastest ride | The plan lands on that time | [Unit](../../tests/unit/cycling-pacing.test.ts) "finds the intensity that gets there" |
| A time to arrive by the work capacity cannot pay for | The plan is slower than asked and says it is the fastest ride it will stand behind | [Unit](../../tests/unit/cycling-pacing.test.ts) "refuses to promise a time" |
| Thinner evidence (low confidence, assumed fade, worse hold-out error) | A wider planning range, still capped at ±50% | [Unit](../../tests/unit/cycling-pacing.test.ts) "widens the range when the evidence is thinner" |
| Past rides with both a route and power | The plan reports how many were replayed and the median error | [Integration](../../tests/integration/cycling-pacing.test.ts) "replays the rides that carry both a route and recorded power" |
| A past ride recording only normalized power | Not replayed: normalized power is not the mechanical power the physics solves | [Unit](../../tests/unit/cycling-pacing.test.ts) covers the solve; the hold-out reads `averagePowerWatts` alone |
| No past ride with both | The plan says it has not been checked against a ride actually done | [Integration](../../tests/integration/cycling-pacing.test.ts) "says plainly when no ride can check the plan" |
| The stored samples are deleted, the tables kept | The same plan is still produced | [Integration](../../tests/integration/cycling-pacing.test.ts) "reads only the stored tables" |
| A setup saved on one race, then a second race opened | The second race offers it, marked as coming from a previous race | [Integration](../../tests/integration/cycling-pacing.test.ts) "offers the setup of the previous race" |
| A setup saved against a stale revision | `STALE_REVISION` | [Integration](../../tests/integration/cycling-pacing.test.ts) "refuses a draft saved against a revision that has moved on" |
| A setup saved for a race with no course | Refused, asking for a course first | [Integration](../../tests/integration/cycling-pacing.test.ts) "refuses to save a plan for a race with no course" |

## Observed implementation — required

Implemented in this change, verified locally by the unit and integration tests listed above. Not verified in a running browser.

- Contracts: [`power.ts`](../../packages/contracts/src/power.ts) (durations, stream and curve schemas, the critical-power model, the profile and its prediction) and [`cycling-pacing.ts`](../../packages/contracts/src/cycling-pacing.ts) (bike setup, objectives, the plan and its sections, the settings input). `cycling` added to `raceTypes` in [`domain.ts`](../../packages/contracts/src/domain.ts).
- Recorded power, in Activity records: [`power-curve.ts`](../../plugins/activity-records/power-curve.ts) normalizes a stream and derives its mean-maximal tables; [`power-model.ts`](../../plugins/activity-records/power-model.ts) fits critical power, measures or assumes fade and predicts a power for a duration; [`power-repository.ts`](../../plugins/activity-records/power-repository.ts) stores and reads them; migration [`009-power.sql`](../../plugins/activity-records/migrations/009-power.sql).
- Pacing, in Race analysis: [`pacing.ts`](../../plugins/race-analysis/pacing.ts) solves speed and rides the course; [`pacing-holdout.ts`](../../plugins/race-analysis/pacing-holdout.ts) replays past rides; [`pacing-repository.ts`](../../plugins/race-analysis/pacing-repository.ts) and migration [`003-cycling-pacing.sql`](../../plugins/race-analysis/migrations/003-cycling-pacing.sql) hold the per-race setup; [`pacing-service.ts`](../../plugins/race-analysis/pacing-service.ts) exposes the `pacing` read and the `pacing-settings` write; [`pacing-tab.tsx`](../../plugins/race-analysis/pacing-tab.tsx) and [`pacing-figure.tsx`](../../plugins/race-analysis/pacing-figure.tsx) present it.

Evidence: [unit tests](../../tests/unit/cycling-pacing.test.ts), [power curve unit tests](../../tests/unit/power-curve.test.ts), [power model unit tests](../../tests/unit/power-model.test.ts), [integration tests](../../tests/integration/cycling-pacing.test.ts).
Limits: no browser verification of the Pacing tab in either theme; no measurement of storage growth; the hold-out check was exercised only against synthetic rides whose power is constant by construction, so its median error reflects the fixture as much as the physics. A ride that carries no average power is skipped rather than replayed from its normalized power, which is a measure of effort and not of the watts delivered.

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
