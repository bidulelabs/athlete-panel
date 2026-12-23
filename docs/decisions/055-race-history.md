# 055. Share one scoped race history projection

## Record

Status: proposed for review on 2026-12-22. [Issue #450](https://github.com/bidulelabs/athlete-panel/issues/450) asks for explicit agent permissions and equivalent owner and agent totals. The storage and comparison choices below are proposed implementation details.

## Context

An existing race may have only a plan, a frozen watch summary, a newer recording link or a result without a recording. Existing matching access authorizes a different operation. A filtered page cannot determine season totals or best times.

## Decision and rationale

Use Training event IDs and an optional owner-controlled edition field on the revisioned event. Keep the standard audit and undo path. Use one Race analysis projection for the UI and Agent Bridge. Apply the grant and redact sources before computing comparisons, totals and pages. Offer independent opt-ins for history and reviewed metrics. A race-only grant can exclude all general history categories.

## Consequences

The projection reads eligible historical facts on each query. A single-athlete history does not require another index of results. Watch time and owner elapsed time stay distinct. The limits on page size and suggested editions bound the response. Revisit these rules when official results become available. An older installation requires a matching backup after new records are saved.

## Relationships

This complements [race recording decisions](051-race-recordings.md) and [Full coaching matching](054-full-coaching-race-matching.md). The original opt-in defaults change for new private Full coaching connections under [decision 056](056-race-results.md). See [race history](../features/race-history.md).
