# Feature: Cycling race pacing

## Purpose and scope

Help the owner plan a cycling race section by section in watts: the power to hold on each climb and each flat, the speed and the time that power produces, the arrival at every aid station and at the finish, and what that effort costs against what the owner can actually sustain. Every number comes from the owner's own recorded rides, never from a generic table.

Cycling pacing extends [race course analysis](race-analysis.md); it is not a second plugin. The course, its sections, the aid stations and their cutoffs, the nutrition schedule, the scenarios, the race card and the post-race review already belong to Race analysis and to Training, and a cycling race uses all of them unchanged. This feature adds one thing to that stack: a second estimator, power-based, beside the existing running and hiking pace fit, and the pacing plan that estimator produces.

Outside scope, each needing its own specification before any work:

- A weather forecast read from a provider and applied per section at the hour of passage. A cycling race keeps the manual effort and weather percentages of [race preparation](race-preparation.md#intended-behavior). A forecast means an outbound request carrying the coordinates of the course, so it repeats the privacy question already decided for map tiles in [ADR 037](../decisions/037-race-course-base-map.md) and needs the same kind of opt-in and decision record.
- Surface classification read from a map source. Section surface stays the owner's own terrain setting, read as described under [Surface](#surface).
- Export to a bike computer, as a course file carrying power targets, fueling prompts and cutoff margins.
- Live navigation, a public share link, an offline mobile application.
- Indoor and trainer pacing, triathlon splits, and running or hiking races, whose estimator is unchanged.
- Training prescription. This feature plans one event; it writes no workout and no training plan.

## Intended behavior

Specification status: **draft**. Nothing below is approved and implementation has not started.

Requirement source: the owner's request in the development conversation of 2026-12-21 — a race-planning capability that reads the owner's connector data rather than Strava and that, for a given GPX course, shows the optimal strategy, the power that can be held on a given climb, the estimated time and the fueling — together with the public pages of a reference product (`ridaro.app`, its home page and its public example plan, read 2026-12-21). The reference product establishes what kind of output the owner wants to see. It establishes no number, no formula and no physiological claim: it is a competitor's marketing surface, not a source of requirements.

Every constant, coefficient and threshold in this document is an explicit product assumption of this document, labelled where it appears. None is a validated physiological prescription, none is approved by the requirement source, and all of them await the owner's agreement and real-world validation. The existing honesty discipline of race analysis applies in full: a planning range is not a calibrated confidence interval, extrapolation is named, and an estimate that cannot be trusted is withheld rather than invented.

### Race type

A race carries a `raceType` of `trail`, `road` or `cycling`; today the enum holds the first two ([domain.ts](../../packages/contracts/src/domain.ts), `raceTypes`). `cycling` is added to it. The type lives in the event payload owned by Training, so no SQL migration is needed, and a race stored without a type stays a trail race.

The owner chooses **Cycling** in the **Race type** field of the event window of Calendar and of **Add event** on Races, beside **Trail** and **Road**. An assistant may set it under the existing permission to create races, exactly as it sets the other two, and the proposal review shows it.

A cycling race opens on **Course** and has the tabs of a trail race plus **Pacing**, in the order **Course**, **Pacing**, **Preparation**, **Race day**, and **Review** once the review is open ([race-tabs.ts](../../plugins/race-analysis/race-tabs.ts)). Scenarios and Nutrition stay folds of Preparation, and the race card stays on Race day. An address naming a tab the race does not have opens Course, as today.

Changing the type of a race removes nothing: a cycling race turned back into a trail race keeps its pacing plan stored and shows it again when it is turned back.

### Prerequisite: recorded power

A pacing plan needs the owner's power history. It is not computed from an FTP typed into a form, and it is not computed from the average power of a ride: the question "can you hold 205 W for the 1 h 14 of this climb, after four hours of racing" is answered by a power-duration curve and by what the owner has done late in long rides.

Nothing in the application stores that today. An activity carries `averagePowerWatts` and `normalizedPowerWatts` and nothing else ([domain.ts](../../packages/contracts/src/domain.ts)); the iGPSport import reads the records of a FIT file but keeps only the route ([fit.ts](../../plugins/igpsport/fit.ts)), and the Garmin plugin records no power at all. The owner is building an iGPSport connector with second-by-second power in a separate development session. This feature depends on it and must not duplicate it.

What this feature requires of whichever plugin owns the streams, as an interface to agree with the integration owner and not as a design for that plugin:

- For each cycling activity holding power, a **mean-maximal power table**: the highest average power sustained over each of 5 s, 15 s, 30 s, 1, 2, 3, 5, 8, 12, 20, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480, 600 and 720 min, in whole watts, omitting any duration longer than the ride. Twenty-two numbers per ride (*assumption*: these durations, chosen to cover a sprint to a twelve-hour day).
- The same table restricted to the part of the ride after the third hour, when the ride is longer than four hours, so durability can be measured instead of assumed (*assumption*: that cut).
- Per activity: start, moving duration, distance, ascent, and whether power came from a meter or was estimated.
- A read bounded by date range, over cycling activities only, answering the tables and nothing else. Raw streams are never read at plan time.

The tables are computed once, where the file is decoded, and stored with the activity. Rides imported before that work carry no table; the feature says so rather than guessing, and recovering them is a question for the connector's own specification, not this one.

Until that read exists, a cycling race shows its course, sections, stations and nutrition as a trail race does, and the Pacing tab says what is missing. This is the same shape as the existing `estimateReasons`: the reason is named, the estimate is withheld.

### The rider and the machine

Physics needs mass and drag, and the application stores neither: there is no body mass anywhere in the profile. A cycling race therefore carries a **setup**, stored by Race analysis with the pacing plan:

- Total mass in kilograms — rider, bike, kit, full bottles and food — from 30 to 200 kg. One figure, because that is what the equations use; the form explains what to weigh.
- An aerodynamic drag area `CdA` in m², from 0.15 to 0.60, chosen from three named positions, each with a stated default value (*assumptions*: 0.40 upright, 0.32 on the hoods, 0.26 in the drops) and editable.
- A drivetrain loss in percent, from 0 to 8 (*assumption*: 2.5 % by default).

A new race starts from the setup of the owner's most recent cycling race, so the figures are typed once. A global default belongs in the athlete profile, which another plugin owns; it is deliberately not added here.

### The power model

The plan is computed over the 25 m resampled, median-smoothed profile that already produces the distance, the smoothed climbing and the sections ([race-analysis](race-analysis.md#observed-implementation)), so a pacing plan and the course figures can never disagree.

For a step of the profile, at a target power `P`, the speed `v` is the root of

`P × (1 − loss) = ½ × ρ × CdA × v³ + Crr × m × g × v + m × g × sin(arctan(grade)) × v`

with `g = 9.80665 m/s²` and `ρ` the air density at the mean altitude of the step from the barometric formula at a stated reference temperature (*assumption*: 15 °C at sea level, pending the weather work). The equation is solved by bisection on a bounded speed interval; a step where no positive root exists inside it is reported, not clamped silently. Kinetic energy between steps is ignored (*assumption*, stated in the plan: it matters on repeated short ramps and is worth revisiting).

A **descent** is not pedalled. A descending step coasts at the speed the same equation gives at zero power, capped at a stated safe speed per slope band (*assumption*: a cap the owner can lower, never raise beyond the stated maximum, and shown as a cap rather than a target). The plan never asks for watts on a descent and never implies a cornering speed.

### What is sustainable

From the mean-maximal tables the feature fits a two-parameter critical-power model over the durations from 2 to 20 min: `P(t) = CP + W′/t`, with `CP` bounded to 50–600 W and `W′` to 5–40 kJ (*assumptions*: that window and those bounds). `CP` is not called FTP and is not written to the athlete profile.

The power a rider can hold for the whole of a long race is not `CP`, and the gap between the two is the part a generic model gets wrong. It is read from the owner's own long rides: the highest normalised power actually held over a duration close to the planned one, in the rides whose duration is within a quarter of it. With fewer than three such rides the feature states that it is extrapolating, widens the range and names the dimension, as the running estimator already does.

Targets **ease across the race**. Where the post-third-hour tables exist for at least three long rides, the fade is measured from them. Where they do not, a provisional fade is used and said to be provisional (*assumption*: 1.5 % per hour after the third hour, capped at 10 % — the reference product shows about 7 % over a twelve-hour day, which is consistent, and consistency is not validation).

Above `CP` the plan spends `W′`. A balance is tracked across the whole course, drawn down on any step above `CP` and recovered below it at a stated rate (*assumption*: a recovery time constant that the plan names). A plan that would empty the balance before the last climb is refused and the section that empties it is named: this is the mechanism behind "don't blow up on the first climb", and it is the reason the first hours carry a **ceiling** as well as a target.

### Objectives

The owner chooses one objective on Pacing:

- **Comfortable** — a stated fraction of the sustainable target (*assumption*: 0.90).
- **Recommended** — the sustainable target itself. The default.
- **Fastest sustainable** — a stated fraction above it (*assumption*: 1.05), allowed only when the `W′` balance stays above its floor with the fade applied.
- **Arrive by** — a clock time. The feature solves for the intensity that arrives at it, by bisection over the same model, and says plainly when no intensity inside the sustainable band arrives in time, rather than returning an effort the owner cannot hold.

Each objective produces, per section, a target **range** rather than a single figure, because a rider holds a range on a climb and not a number. The range widens with the uncertainty of the model, not arbitrarily.

### Surface

A cycling race reads the existing terrain level of each section, 1 to 5, as a rolling-resistance class rather than as the generic 3.5 % difficulty multiplier the running estimator applies. Each level maps to a stated `Crr` (*assumption*: 0.004 smooth asphalt, 0.006 worn asphalt, 0.009 hard gravel, 0.014 loose gravel, 0.020 cobbles or rough track), shown beside the level in the editor so the owner knows what they are choosing. No new storage, no new editor, and a race whose terrain was set for a different purpose keeps the level it has.

This is a product reinterpretation of an existing field, and the plan says so. It is not a measured surface classification.

### The Pacing tab

The tab holds, in this order:

1. **Expected finish** — clock time when the plan has a start, with its planning range, moving time and stopped time, over the same stations and stops as Race day. The one large figure, as on the race card.
2. **The effort** — average power, normalised power as a proxy, the ceiling for the first three hours, and the share of the sustainable budget the plan uses.
3. **The sections** — one row per course section: distance, ascent and descent, average grade, surface, target power range, estimated speed, duration and the clock time at its end. The climbs are also listed on their own, in course order, with the target, the duration and the time at the summit, because that is the table a rider reads the night before.
4. **The strategy** — the targets of the early, middle and late thirds, and the ceiling, in one line each.
5. **Why this plan** — how many rides were analysed and how many carried a power meter, the longest comparable ride, how many climbs like the key climb the owner has ridden, the hold-out check described below, the named extrapolations, and the confidence the feature claims.

The existing cursor of Course gains the target power of the selected point and the time of passage, so the profile, the route and the plan share one selection. Nothing else on Course changes.

### Confidence and its checks

The planning range reuses the rules already written for the running estimator: at least ±15 %, widened by hold-out error, by sparse evidence and by extrapolation, capped at ±50 %, and explicitly not a calibrated probability interval.

The hold-out check is a replay: for each past ride that has both a route and power, the feature predicts its moving time from its own route at its own recorded average power, and compares. A ride is never fitted to its own result. The count of replayed rides and the spread of their errors are shown under **Why this plan**, and they widen the range. This is the honest version of the reference product's claim to have replayed a rider's past rides.

A cycling race with a course but no usable power history shows no estimate and no targets, and names what is missing — as the running estimator already does with fewer than three usable efforts.

### What stays as it is

Aid stations, cutoffs and their margins, the nutrition schedule and its bottles and refills, the gear list, the up-to-four scenarios with their comparison table, the race card and its downloadable file, and the post-race review with its per-station comparison all keep their current behaviour and read the new estimate wherever they read the old one. The manual effort and weather percentages still multiply the moving time. A cycling race needs no new nutrition model: carbohydrate, fluid and sodium per hour are already owner settings, and the schedule already works from the estimate and the stations.

## Acceptance scenarios

Proposed, awaiting agreement with the intended behavior above.

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| A race is created with type **Cycling** | It opens on Course and shows Course, Pacing, Preparation and Race day; Review appears on the race date | Proposed unit test on `raceTabsFor`, proposed browser flow |
| A cycling race is turned into a trail race and back | The pacing plan and setup are unchanged and show again | Proposed integration test |
| A course and a power history are present | Pacing shows an expected finish with its range, a target range per section, a ceiling for the first three hours and the climb table | Proposed unit tests on the estimator, proposed browser flow |
| No cycling activity carries a mean-maximal table | No estimate and no target; the tab names the missing power history | Proposed unit test, mirroring the existing `estimateReasons` tests |
| Fewer than three long rides near the planned duration | The plan is produced, the range is wider, and the extrapolated dimension is named | Proposed unit test |
| A plan whose `W′` balance empties before the last climb | The objective is refused and the section that empties it is named | Proposed unit test |
| **Arrive by** a time no sustainable intensity reaches | No plan; the tab says the time is out of reach rather than returning an unholdable effort | Proposed unit test |
| A descending section | A coast speed with its stated cap, no power target, and no cornering guidance | Proposed unit test |
| A section terrain level is changed | The `Crr` of the new level and its effect on speed and time are previewed before saving, as terrain already is | Proposed unit test, proposed browser flow |
| The course is replaced | The pacing plan is recomputed over the new sections; the setup and the objective are kept | Proposed integration test |
| A stale revision on saving the setup or the objective | The draft is kept with its original revision, as other race drafts are | Proposed integration test, matching the existing draft-guard tests |
| A past ride with route and power | It is replayed for the hold-out check and is never fitted to its own result | Proposed unit test |
| A race with a course, power history and stations | The station arrivals, cutoff margins, nutrition schedule and race card read the new estimate and reconcile with the section table | Proposed integration test |
| Both themes, desktop and phone, with synthetic data | The section table, the climb table and the strategy are legible and the tab is operable by keyboard | Proposed browser flow, per [the development guide](../development.md#verification) |

## Observed implementation

Implementation has not started. No code, schema, contract or test for cycling pacing exists in the repository.

What exists and what this feature would build on: [Race analysis](../../plugins/race-analysis) owns the course, the 25 m profile, the terrain sections, the stations and the running estimator ([estimate.ts](../../plugins/race-analysis/estimate.ts), a two-coefficient relative-error fit over pace and climbing cost, with a fatigue term and a bounded planning range); [the shared contracts](../../packages/contracts/src/race-analysis.ts) hold the course, estimate and mutation schemas; Training owns the race event, its `raceType` and the race plan with its stations, nutrition, gear and free-text pacing lines ([domain.ts](../../packages/contracts/src/domain.ts)); and the athlete profile holds `ftpWatts` and power zones, which this feature neither reads nor writes.

Evidence: static reading of the files cited above on 2026-12-21, at commit `e065db2`, with the iGPSport plugin and the contract changes of that work uncommitted in the tree.

Limits: static inspection, no runtime validation. The reference product was read from its public marketing pages and one public example plan; its model, its constants and its accuracy are not known and nothing here is derived from them.

## Discrepancies and open questions

- **Where the power tables live, and who computes them.** Expected: a bounded read over cycling activities, as described under [Prerequisite: recorded power](#prerequisite-recorded-power). Observed: nothing stores power streams or any curve; the iGPSport connector that will carry second-by-second power is being built in a separate session and has no contract for it yet. Impact: the feature cannot produce a single target until this is settled, and a wrong boundary here means two plugins computing the same curve. Resolution: agree the read with the integration owner before any pacing work starts, and record it in the connector's own specification. Decision needed.
- **Whether this belongs to Race analysis at all.** Expected: one owner for the course and its estimate. Observed: a separate plugin could not mount a tab on the Races page — the slot kinds of [the SDK](../../packages/plugin-sdk/src/index.ts) have no race-tab kind — so it would need its own route and would hold a second, competing finish estimate. Impact: a split would duplicate the course read and the estimate. Resolution: implement inside Race analysis as a sport-dispatched estimator; revisit only if the host gains a race-tab slot. Proposed, needs the integration owner's agreement.
- **Body mass has no home.** Expected: one figure the owner maintains. Observed: no body mass is stored anywhere; the per-race setup proposed here would be typed per race and copied forward. Impact: a figure repeated per race drifts. Resolution: if the owner wants one maintained figure, it belongs in the athlete profile and needs that plugin's agreement and a migration. Decision needed.
- **Every constant.** Expected: validated coefficients. Observed: the `CdA` defaults, the `Crr` scale, the drivetrain loss, the 2–20 min fitting window, the `CP` and `W′` bounds, the fade, the `W′` recovery constant, the objective multipliers and the descent caps are all product assumptions written by this document. Impact: the plan looks precise and is not. Resolution: hold the specification in draft, label every constant in the interface as this document labels it, and validate against the owner's own races before any of it is called approved.
- **A plan is not coaching.** The plan says what to hold; it does not say whether the owner is ready to race. Resolution: keep it out of scope, and keep the [training-coaching skill](../../.agents/skills/athlete-panel-training-coaching/SKILL.md) the place where readiness is discussed.

## Contracts and constraints

- Contracts: [race analysis](../../packages/contracts/src/race-analysis.ts) gains the pacing plan, the setup and the power-based estimate; [domain](../../packages/contracts/src/domain.ts) gains `cycling` in `raceTypes`; [operations](../../packages/contracts/src/operations.ts) gains the owner reads and mutations of the plan. Coordinate all of it, and the power read, with the integration owner, per [the project instructions](../../AGENTS.md).
- Migration: one additive migration in [race analysis](../../plugins/race-analysis/migrations), holding the setup, the objective and the stored plan, one row per race, guarded by the existing analysis revision and sharing the existing domain lock, maintenance and idempotency mechanisms. `raceTypes` needs none: the type lives in the event payload.
- Architecture: Race analysis keeps ownership of the course and the estimate; Training keeps ownership of the event and the race plan; no training rule moves into a host service. Update [architecture](../architecture.md) when the power read crosses a plugin boundary.
- Rationale: the ownership choice above, the reinterpretation of terrain as rolling resistance and the per-race setup each deserve a decision record if they are accepted; [ADR 022](../decisions/022-race-course-analysis.md) holds the original course-analysis ownership rationale.
- Privacy: the plan is computed locally, from stored data, with no outbound request. Keeping it that way is what puts the weather forecast and the surface lookup outside this scope.
- Safety: the plan never prescribes a descending speed, never raises a descent cap beyond its stated maximum, and states that its targets are planning assumptions and not a physiological prescription. It is not medical or training advice.
- Accessibility and presentation: the shared controls, typography, selected units and paired themes of [the design system](../../DESIGN.md) and [shared UI](shared-ui.md) apply; the section and climb tables follow the existing race tables, and colour is never the only carrier of meaning.

## Verification and release details

[Development and verification guide](../development.md#verification)

Verify with synthetic fixtures only: a synthetic course with a long climb and a long flat, and synthetic rides carrying mean-maximal tables, including a rider with no power history, one with three rides and one with a full year. Never production credentials or data. Check the desktop planning path and the phone review path in both themes, as the project instructions require.

Release will need the coordinated composition refresh described in the development guide once the plugin versions change, and the power read must ship before or with the first pacing release — a pacing release without it produces a tab that can only explain itself.

Implementation and rollout tracking: not yet opened. This specification is the first artefact of the work.
