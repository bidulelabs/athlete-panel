# ADR 063: Plan cycling power from critical power and a physical speed solve

## Record — required

Status: accepted
Recorded on: 2026-12-22
Status basis: Owner instruction to implement [issue 462](https://github.com/bidulelabs/athlete-panel/issues/462) overnight. The issue states the shape of the answer ("power targets per course section", "every constant is an assumption") and leaves the model to the implementation.

## Context — required

The Race analysis plugin already estimates a trail or road finish time by fitting the athlete's own past efforts: a pace, a climbing cost and a fatigue term, with a planning range that starts at ±15%. That approach cannot be reused for cycling. On a bike, speed is dominated by physics the athlete does not control through effort alone — mass, frontal area, gradient, air density — so the same power produces wildly different speeds on different sections of the same course. Fitting a cycling pace from past rides would learn the courses, not the rider.

Constraints:

- The honesty discipline of this application: a planning range, never a confidence interval; a ±15% floor and a ±50% cap; extrapolation named; product assumptions stated on screen; measured and assumed labelled apart.
- Nothing may read or write the FTP in the athlete's profile. Critical power is a different quantity, fitted from different evidence.
- Body mass, CdA and drivetrain loss have no home in the application. There is no equipment record that carries them.
- Weather is explicitly out of scope for this change (it is [issue 464](https://github.com/bidulelabs/athlete-panel/issues/464) part 1, which needs its own decision about an external host).

## Decision and rationale — required

The plan is produced in two separable layers.

**Physiology — what the athlete can hold.** A critical-power model (`criticalPowerWatts`, `workCapacityJoules`) fitted by a straight-line fit of work against time over the 2–20 minute window, from the mean-maximal tables of [ADR 062](062-recorded-power-streams.md), over a bounded 365-day lookback. A fit landing outside 50–600 W of critical power or 5–40 kJ of work capacity is refused rather than pulled back to the bound, because that is the shape steady riding produces. Below three rides with power no model is produced at all and the screen says what is missing, rather than planning from a generic table. Decline in sustainable power past the first hour ("fade") is measured inside the athlete's own four-hour-plus rides when any exist — each ride's best effort after its third hour against its best over the whole ride, divided by three, median across rides — and otherwise assumed at 2% an hour and labelled `assumed`.

**Physics — what that power produces on this course.** For each *gradient the course actually holds*, not for each section, the speed that balances `P_wheel = v·(m·g·(sinθ + Crr·cosθ)) + ½·ρ·CdA·v³` with `P_rider·(1 − loss)`, solved by bracketed bisection. Air density comes from the barometric formula at the average altitude of the course, at 15 °C. Rolling resistance is read from the existing editable terrain level 1–5 as a resistance class (0.004 to 0.017).

The two layers meet in a single intensity, a share of fade-adjusted critical power, chosen by the objective: 0.68 comfortable, 0.78 recommended, 0.88 fastest sustainable, or solved by bisection for a time to arrive by. Climbs are planned 6% above that target and rolling flats 4% below. Descents are coasted: no power target at all, and speed capped at 55 km/h. The ride is then simulated section by section, carrying work-capacity balance forward with exponential recovery below critical power, and the intensity is reduced until the balance never drops below a quarter of the work capacity.

**What holds the target down over a long race, amended after review.** The objective shares are a share of critical power and carry no notion of how long the race is, so a 250 km day was opened at the same fraction as a 60 km one: 182 W on the flat off a 215 W critical power for a planned 7h52, which nobody finishes. Only the fade pulled it down, and 2% an hour starting after the first hour cannot carry an eight-hour event.

The plan now also refuses to ask for more, averaged over the ride, than the athlete has actually averaged over a ride of that length — read from their own mean-maximal table through `predictPower`, and only where that answer is labelled measured, which is exactly where they have ridden that long. The cap and the finish time are solved together, since holding the target back lengthens the ride and lowers the cap with it. Where no ride reaches the distance there is no cap: inventing a second duration curve on top of the fade would be two assumptions where there was one, so the plan states instead that the target rests on the assumed fade and is the part most likely to ask too much.

This narrows the hole rather than closing it, and the specification says so. The cap is a best *average* used as a ceiling, which for a rider whose only long ride was an easy tour is too cautious — the right direction to be wrong in on a long race, named on screen, and raised by one hard long ride. What fraction of critical power is actually sustainable over eight hours is not something this application's data can answer.

**How fast the rider descends, amended after review.** The plan descended every rider at 55 km/h. Review and the owner both put it the same way: descending is not a physics result. Gravity sets what is possible, and what a rider takes is cornering, road knowledge and nerve — "generally above 65 km/h I start braking, where other riders are at 80 or 90 with no trouble". One constant made the whole feature's claim — that it is computed from the owner's own riding — false for the part of a mountain course where the most time is won or lost.

It is now measured the way the climbing is: from the owner's own rides. Recorded routes already carry a timestamp per point, so speed and gradient are both readable with no import change and no new storage. Over windows of about 100 m, so that a metre of elevation error does not read as a 20% gradient, each window gives a speed and a gradient; windows are grouped into one-point gradient bands and each band takes the 85th percentile of the metres descended. The maximum would be one lucky straight or one bad fix; the mean is dragged down by every junction and hairpin. Between bands the figure is read across; past the steepest band measured it is held rather than extended, because a rider braking at 62 km/h on −8% is at their own limit, not at gravity's. A band with under 2 km behind it is left out and 55 km/h stands in for those gradients, labelled as an assumption on the screen.

Two consequences accepted rather than solved. The figure is a speed for a gradient, not for a corner, so a technical and an open descent at the same gradient are planned alike. And the hold-out replay now descends at this measured speed, which was read from rides the replay overlaps — the replay and the plan are the same model, which is what the error is meant to measure, but the error is optimistic about descending. Leave-one-out measurement would remove that.

**Where the speed is solved, amended after review.** The speed was first solved once per section, from the section's own net gradient. That let the climbing and the descending inside a section cancel: 20 km holding 600 m of ascent and 600 m of descent was planned as flat ground and finished in 35 min 38 s, where the same course split into a climb and a descent took 53 min 50 s. Because sections are merged and split by hand for display, the finish time followed the layout rather than the course — 51% of it, over 20 km, decided by an editing choice.

The speed is now summed over the metres themselves. Each section carries the distance it holds at each gradient, binned at a tenth of a point from the 25 m profile the course already has — coarse enough that the intensity search, which rides the whole course dozens of times for one plan, solves a few hundred speeds rather than tens of thousands — and its time is the sum of those metres over the speed each gradient produces, each bin taking the target its own gradient earns. Merging two sections adds their bins, and a sum over the union is the sum over the parts, so the finish time cannot move with the carve-up — the three layouts above now agree to the second.

Consequence, stated rather than solved: fade and the work-capacity balance are still sampled at section boundaries, using the section's time-weighted mean power. A hard rise inside rolling ground therefore depletes the reserve as its average rather than as the rise it is, and a layout change can still move the reserve by a little where it cannot move the time. Carrying the balance through the bins in course order would need the bins kept in course order, which is what binning gives up to stay affordable.

Sections also gain a fourth label, `rolling`, for ground where at least a fifth climbs and a fifth descends. A net gradient cannot express it, and calling such ground flat was the reading that made the old arithmetic plausible.

The planning range starts at the ±15% floor and is widened by the median error of the hold-out check, by low or fair confidence in the curve, by 10 points when the course is more than a quarter longer than the longest ride ever recorded with power, and by 5 points when fade is assumed rather than measured; it is capped at ±50%.

The hold-out check replays past rides that carry both a saved route and recorded power, at the power the athlete actually held on each, and compares the predicted duration with the real one. No ride is fitted to its own result. This checks the physics — mass, CdA, rolling resistance and the speed solve — and says so; it does not check the physiology.

Bike setup (total mass, CdA, drivetrain loss) is stored per race in `race_analysis.pacing`, defaulted from the most recently updated other race and otherwise from stated defaults (80 kg, 0.32 m², 2.5%), with the source shown on screen. Nothing is written until the owner saves, so a suggested setup is always visibly a suggestion.

Rationale: separating the two layers is what makes either one auditable. The physics can be checked against real rides, and is. The physiology is the athlete's own recorded power or there is no plan. Every constant that is neither — the objective shares, the climb/flat split, the terrain-to-resistance mapping, the recovery constant, the work-capacity reserve — is a product assumption, and each is named in the plan's own explanations rather than buried in the code.

## Consequences — required

- Benefits: a plan in watts that is traceable to the athlete's own recordings; a physics layer that is checked against rides actually done; every assumption visible on the screen that uses it; no new dependency and no external service.
- Costs and risks: the critical-power window, the bounds, the objective shares and the terrain mapping are assumptions presented to a single athlete who cannot easily falsify them (prediction, not an observation). Reading an editable difficulty field as rolling resistance is a reinterpretation of what the owner entered it for. Weather, wind and drafting are ignored entirely, which on a windy day dominates everything the model does account for. The work-capacity reserve only ever binds for an arrive-by objective, since no other objective puts the athlete above critical power on this course shape — an observation from the unit tests, not a design goal.
- Reconsider when: weather arrives (issue 464 part 1), which changes air density and adds wind; or when a measured CdA becomes available from the rides themselves, which would remove the largest unverified entry.

## Alternatives — conditional

- **Reuse the trail estimator with a cycling pace.** Rejected: it would fit the courses rather than the rider, as described in Context.
- **Plan from FTP and percentage zones.** Rejected: it reads a profile field this change is not allowed to touch, it carries no work capacity so it cannot reason about a surge up a climb, and FTP is not the quantity measured by the mean-maximal tables.
- **A full differential-equation W′-balance model with separate recovery time constants per rider.** Rejected for now: the parameters cannot be fitted from three rides, so it would add precision the evidence does not support.
- **Ask the athlete for a target average power and only compute times.** Rejected: it moves the hardest judgment back to the athlete, which is the thing the feature exists to help with.

## Relationships — conditional

- Related requirements: [Cycling race pacing](../features/cycling-race-pacing.md).
- Related decision: [ADR 062](062-recorded-power-streams.md), which owns the stored evidence.
- Related decision: [ADR 022](022-race-course-analysis.md), which established course analysis and the planning-range discipline this follows.
