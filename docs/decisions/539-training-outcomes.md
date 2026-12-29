# 539 · Derive training outcomes from accepted evidence

## Record

Status: proposed

Recorded 2026-12-27. [Issue 539](https://github.com/bidulelabs/athlete-panel/issues/539) approves the workflow. The storage and replay choices are proposed here.

## Context

An athlete can complete every workout and skip the only test. Measurements, protocols and shared access can also change after a recommendation. A saved success flag would outlive the evidence supporting it.

## Decision and rationale

Training evaluates the accepted objective revision on demand. Reuse benchmark attempts and exact recording comparisons. Keep explicit athlete answers as revisioned Training records keyed to the accepted revision. Return an evidence citation binding the selected sources, scoped objective page, review day and result. Agent Bridge replays the citation when drafting, reviewing and applying. A separate source digest lets the owner revisit a visible coaching decision without rewriting it or depending on the original connection remaining active.

## Consequences

- The plan, agent and weekly review can explain the same selection and exclusions. Reads need no persistence or background job.
- Resolving evidence costs another read. Restrict automatic reads to active objectives due for review. For a [current review](../features/training-outcomes.md), compare sources only when saved and current coverage fingerprints agree. A correction there can trigger reassessment even if the selected result stays the same. Different or absent coverage precludes comparison. Keep the original evidence without reconstructing earlier permissions.
- Revisit report granularity if athletes need multiple independent reported tests on the same day. Recorded benchmarks already distinguish attachments.

## Relationships

See [Training outcomes](../features/training-outcomes.md) and [architecture](../architecture.md).
