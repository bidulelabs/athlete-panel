# 557. Separate workout dates from connection lifetime

## Record

Status: accepted for new private Full coaching approvals. On 27 December 2026 the owner approved the [issue 557 design](https://github.com/bidulelabs/athlete-panel/issues/557) and requested Phase 1 implementation. [Execution record](../plans/workout-dates.md)

## Context

An athlete deciding next week's effort needs to correct last week's record first. History access alone could show the earlier session without allowing the agent to propose a change. A recording made the next day also fell outside the original historical approval.

## Decision and rationale

Store optional inclusive workout dates on the planning permission. By default a new private Full coaching connection shares all workout dates. Resolve history through the current day in the athlete's time zone within the chosen limits. Keep ordinary planning, injuries, selected races, private fields, record categories and access expiry separate. An explicit owner save on an eligible active connection changes only the workout dates. A missing field preserves exactly the saved permissions.

Use the existing paged history protocol for discovery and a bounded dated snapshot for the proposed edits. An unbounded context would retain the athlete's entire training history for a small correction. Bind proposals to the original window and recheck affected sources and live access when applying the batch.

## Consequences

The owner can review a past log and future change together. Expired access prevents Apply on these proposals even before the independent seven-day deadline. Older approvals still work as issued. A review spanning a local day change can require a fresh history read. [Upgrade and rollback](../development.md#workout-date-upgrade)

## Relationships

Partially supersedes the fixed history end and workout proposal start in [ADR 044](044-open-agent-dates.md) and the independent application rule in [ADR 027](027-agent-access-lifetime.md) only for the new permission. Preserves [Full coaching defaults](050-full-coaching-defaults.md).
