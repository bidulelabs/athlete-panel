# 535 — Share interval measurement through Activity Records

## Record

Status: proposed

Recorded on 2026-12-26. [Issue 535](https://github.com/bidulelabs/athlete-panel/issues/535) requests reuse of the race comparison definitions. The [approved feature scope](../features/activity-comparisons.md#intended-behavior) covers the athlete workflow and measured outcomes. The ownership and invalidation strategy proposed here still needs architectural review.

## Context

A recording may be useful outside a race. Race permissions and edition matching have a separate purpose. A stream replacement can change an interval without changing a summary.

## Decision and rationale

Place the pure interval calculator, directed overlap and interval row definitions in Activity Records. Use Training’s shared signed change and improvement rules. Resolve recorded benchmark attempts through Training and pin both the recording and protocol revisions. Reuse the versioned neutral result from [455](455-race-comparisons.md). Keep race selection in Race analysis. Require the additional race grants for ordinary agent reads of race-linked recordings. Bind evidence to a digest of record revisions, stream and route row generations and linked races. Recompute from the approved snapshot at review and apply.

## Consequences

The expected benefit is consistent arithmetic without a dependency from Activity Records to Race analysis. Row generations can invalidate a link after a database restore or equivalent rewrite. Refreshing evidence is safe in that case. Revisit durable recording revisions if cross-restore links become necessary. Keeping separate calculators would require maintaining two sets of interpolation and stop rules.

## Relationships

[Specification](../features/activity-comparisons.md) · [Verification](../plans/activity-comparisons.md)
