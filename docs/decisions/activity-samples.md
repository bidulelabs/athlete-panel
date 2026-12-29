# Separate individual readings from comparisons

## Record

Status: proposed

Recorded on 2026-12-28. The [feature request and scope](../features/activity-samples.md#intended-behavior) establish the intended access and defaults. The boundary and implementation choices here are proposed.

## Context

An agent needs individual data to evaluate a marked effort. Existing [comparisons](535-activity-comparisons.md) share bounded averages across efforts. A GPX can disclose an athlete's home. Apple can add or withdraw heart readings independently of its workout.

## Decision and rationale

Use explicit optional rights under the same recording selection. Make both visible before approval. Keep the existing history and comparison responses free of individual measurements. Offer a separate read-only query with requested streams, a recording revision and a cursor tied to the grant, query and sensor data. Activity Records calculates coverage and elapsed-window statistics. Apple Health retains ownership of its irregular readings. Keep coaching interpretation in the optional skill.

## Consequences

Older credentials retain their previous access. A single test can be shared without enabling all recordings. A late HR upload requires a fresh read. Pages bound response size, though each request can still scan a full recording. Users can withhold locations entirely. Agents that already downloaded coordinates may keep copies. Revisit retention and read costs with real-world long recording sizes.
