# ADR 062: Store recorded power as a stream plus a derived mean-maximal table

## Record — required

Status: accepted
Recorded on: 2026-12-22
Status basis: Owner instruction to implement [issue 462](https://github.com/bidulelabs/athlete-panel/issues/462) overnight, which names "mean-maximal tables over the durations the plan reads" as the blocking prerequisite and leaves the storage shape to the implementation.

## Context — required

Pacing a cycling race in watts, and the power curve page that reads the same model, both need to know what the athlete has actually held for a given duration. Nothing in the application stored power beyond the per-activity averages already on `activitySchema` (`averagePowerWatts`, `normalizedPowerWatts`).

Issue 462 assumes the iGPSPORT connector of [issue 461](https://github.com/bidulelabs/athlete-panel/issues/461) brings second-by-second power. It does not: 461's own scope defers power streams explicitly, and the connector as merged stores no stream. So the prerequisite had no owner, and 461's issue text says a stream store "belongs beside it in activity records".

Constraints and material assumptions:

- A single-athlete self-hosted instance. One ride a day at most, so the total volume is small, but a 24-hour ride must still fit.
- A plan is re-solved on every keystroke of the setup form. A read that touched raw samples would be far too expensive for that.
- The durations a plan reads must be identical to the durations the power curve page shows, or the two screens will disagree about the same athlete.
- Recordings are imported and replayed. A replay must be able to replace what it wrote.

## Decision and rationale — required

Power recordings live in the Activity records plugin, in two tables written in the same transaction by `savePowerStream`:

- `activity_records.power_streams` — the samples themselves: watts and, when the recording carries it, cumulative distance. One second a sample up to twelve hours (`maxPowerSamples = 43200`); past that the stream is averaged into 2, 4 or 8 second buckets so a 24-hour ride still fits one row. Only watts and distance are kept: no heart rate, no cadence, no coordinates. **Widened by [ADR 064](064-recorded-activity-streams.md)**, which adds heart rate, cadence, speed and a lap index to this row for reading the shape of one session, and which states the one exception it makes to the invariant below.
- `activity_records.power_curves` — the mean-maximal table derived from that stream over the 22 durations of `meanMaxDurationsSeconds` (5 s to 12 h), plus the same table restricted to the part of the ride after the third hour for rides past four hours, a `has_distance` flag and a `model_version`.

Every read that plans or presents reads the tables only. The streams have no reader in this change at all: the hold-out check replays a past ride from the `averagePowerWatts` already carried on the activity, not from its samples. They are stored for one named consumer that does need them section by section — comparing a plan with the ride that was actually done, [issue 464](https://github.com/bidulelabs/athlete-panel/issues/464) part 3 — and until that lands they are written and never read.

`savePowerStream` is the ingest interface. It is provider-agnostic: any importer calls it with an activity id, a start time, the samples and the rider's calendar day for the recording. Its first caller is [Trainer](../features/trainer-control.md), which already held a ride's watts second by second in the browser and now submits them with the ride — an indoor ride carries no route, so it can feed the critical-power fit but never the hold-out replay. The iGPSPORT connector of issue 461, and the Garmin and Apple Health importers, can become callers without any change here.

`model_version` is stored on the derived table and compared on read, so a change to the derivation invalidates the old tables rather than silently mixing two definitions of the same number. Replacing a recording replaces both rows (`on conflict do update`). A recording belongs to its activity the way a route does and goes the same way: `removePowerRecordings` drops both rows, and the Apple Health import calls it where it already drops routes, so re-importing a history does not leave a plan fitted on watts whose activity no longer exists. That call is why Apple Health now requires this version of the store.

Rationale: the derived table is what every hot path needs, it is three orders of magnitude smaller than the stream, and deriving it at write time means a stored stream never exists without its table. Keeping the stream at all is a deliberate cost paid for one named future capability, plan against ridden ([issue 464](https://github.com/bidulelabs/athlete-panel/issues/464) part 3), and for nothing this change ships: the hold-out check runs off the recorded average alone. Storing it now rather than later is a bet that re-importing a history to recover samples is not always possible, not a claim that anything reads it yet.

## Consequences — required

- Benefits: planning reads are bounded and cheap; the pacing plan and the power curve page cannot disagree; any importer can supply power without touching the model; a plan can be checked against rides the athlete has actually done.
- Costs and risks: one ride's samples are a few hundred kilobytes of JSONB, which is a real storage cost for a capability that is mostly unused today (prediction: under 100 MB for a decade of riding on this instance, not measured). Thinning past twelve hours loses detail in the longest rides. A change to the derivation requires a re-derivation pass, which does not exist yet — today a version bump simply hides the old tables until each ride is imported again.
- Reconsider when: a second consumer of the raw samples fails to appear, in which case the streams can be dropped and the tables kept; or if the instance ever holds more than one athlete, where the volume argument changes.

## Alternatives — conditional

- **Derived table only, no stream.** Cheapest, and enough for every screen shipped today. Rejected because the per-section comparison of plan against ridden, already named in issue 464, cannot be reconstructed from 22 numbers, and re-importing history to get the samples back is not always possible.
- **Streams only, deriving the table on read.** Rejected: re-deriving 22 prefix-sum passes over a year of rides on every keystroke of the pacing form is not viable, and the figures would be recomputed differently at each call site over time.
- **Store the table on the activity record itself.** Rejected: the activity record is read by the workspace, the audit log and the agent bridge, and a 22-number table on each would travel into all of them.
- **Store FIT files whole and parse on demand.** Rejected: `.fit` is gitignored and never committed, parsing is expensive, and an importer-specific format in the store would tie the model to one provider.

## Relationships — conditional

- Related requirements: [Cycling race pacing](../features/cycling-race-pacing.md).
- Related decision: [ADR 063](063-cycling-pacing-model.md), which uses these tables.
- Related decision: [ADR 048](048-trainer-recordings.md), which keeps other measurement series out of workspace and agent payloads for the same reason.
- Related decision: [ADR 064](064-recorded-activity-streams.md), which widens the stream row beyond watts and distance.
