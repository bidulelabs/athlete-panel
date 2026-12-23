# ADR 060: Critical power seeded from the profile FTP when no maximal effort was recorded

## Record

Status: accepted
Recorded on: 2026-12-23
Status basis: Owner instruction in response to [review of PR 467](https://github.com/bidulelabs/athlete-panel/pull/467) — asked whether critical power could be interpolated from FTP, was told what the approach costs and what it cannot give, and answered "d'accord on fait comme ça et ouvre une issue pour explorer les alternatives". The issue is [477](https://github.com/bidulelabs/athlete-panel/issues/477).

## Context

[ADR 059](059-cycling-pacing-model.md) fits critical power and work capacity from the athlete's own recorded efforts between 2 and 20 minutes. Review of that implementation found the fit would accept three easy hours at 110 W as a model, and the fix was to refuse a fit landing outside the stated bounds rather than clamp it into them.

Refusing is correct and it has a cost: an athlete who has not ridden a hard 2-to-20-minute effort in the lookback window now gets no model at all, and therefore no pacing plan, no matter how much riding they have recorded. For a rider preparing a long event on long steady rides — the rider this feature exists for — that is the normal state, not an edge case.

[Feature: cycling race pacing](../features/cycling-race-pacing.md) put "any reading or writing of the FTP in the athlete profile" out of scope, and the power curve page states on screen that nothing there reads the profile FTP. The athlete profile already holds an FTP, entered by hand.

Constraints: the model needs two numbers, critical power and work capacity, and an FTP is one number. Work capacity cannot be derived from it. The bounds refusal exists precisely to stop the model asserting numbers the evidence does not carry, so a fallback that quietly asserts them would undo the fix it sits beside.

## Decision and rationale

Where the fit is refused and the profile carries an FTP, the plan uses a model seeded from it: critical power equal to the stated FTP, work capacity assumed at 20 kJ, and `source: 'profile-ftp'` on the model itself so that every reader can tell it apart from a measured one.

Critical power is taken as the FTP with no conversion factor. The literature puts critical power a few percent either side of FTP depending on how the FTP was arrived at, and this FTP was typed in by hand from an unknown protocol; a factor would add precision the input does not have. The 20 kJ work capacity is a population figure for a trained cyclist, not a measurement, and it is labelled as one wherever it appears.

Consequences for the plan: the planning range widens by its own contribution, the explanation says in the athlete's own terms that this came from the FTP they typed and not from their rides, with the work capacity named as assumed, and the plan's own "Built on" figure names the FTP instead of counting rides. That last part matters more than it looks: the figure read "N rides with power · good confidence", which for a seeded model would have credited rides that contributed nothing to it. The stated confidence itself is left describing what it describes — how much recorded power is behind the curve — rather than being bent to carry a second meaning.

The power curve page's claim that nothing there reads the profile FTP is corrected rather than quietly falsified.

This reverses the scope line in the feature specification, which is why it is recorded here rather than folded into [ADR 059](059-cycling-pacing-model.md).

## Consequences

- Benefits: a rider with a year of recorded riding and no recent test effort gets a plan instead of a refusal. The refusal that review asked for stays in place for the measured path, so neither honesty nor availability is traded for the other.
- Costs and risks (predicted, not observed): a typed FTP can be stale or aspirational and nothing here can tell; the assumed work capacity governs the work-capacity reserve, so a rider whose real capacity is far from 20 kJ gets a plan that is too conservative or not conservative enough on repeated climbs. Both are stated on screen. There is also a product risk that a seeded model reads as a measured one despite the labelling, which is why `source` is on the model rather than only in prose.
- Reconsider when: issue 477 settles. Typed 2-and-20-minute efforts would give both numbers from the athlete rather than one plus an assumption, and widening the fitting window would let a hard 25-to-40-minute effort fit directly. Either would make this fallback the third choice rather than the only one.

## Alternatives

**Widen the fitting window instead.** Cheaper, and it keeps every number measured. Rejected as the sole answer because it only helps a rider who has ridden *something* hard; a rider who has ridden only steady still gets nothing. Kept as the first option in 477.

**Ask for typed efforts.** Best of the three on evidence — two durations give both numbers — and the most work, since it needs a new input, its own validation and a persisted record of where the numbers came from. In 477.

**Derive work capacity from the FTP too.** There is no defensible relation; the ratio of work capacity to critical power varies by more than a factor of two between riders of the same FTP. Taking a population figure and calling it assumed is less wrong than taking the same figure and dressing it as a derivation.

**Leave the refusal with no fallback.** The honest option, and the one in force before this decision. Rejected by the owner on the grounds that a plan from a stated assumption, clearly labelled, is more useful than no plan — and the labelling is what makes that true.

## Relationships

- Related requirements: [Cycling race pacing](../features/cycling-race-pacing.md).
- Builds on: [ADR 059: Cycling pacing model](059-cycling-pacing-model.md).
- Implementation or migration tracking: [Issue 477](https://github.com/bidulelabs/athlete-panel/issues/477).
