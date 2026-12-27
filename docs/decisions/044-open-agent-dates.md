# 044. Open dates for general agent connections

## Record

Status: accepted for removing the date selectors and span limits. On 2026-12-16 the owner explicitly chose unrestricted earlier history and future proposals over five years and one year. The [execution record](../plans/open-agent-dates.md) distinguishes that request from implementation choices.

## Context

The approval form asked for two calendar periods alongside the lifetime of the credential. An athlete could confuse how long the assistant could connect with how far ahead it could plan. Choosing a race also shortened planning to race day.

## Decision and rationale

General connections share all permitted history through the approval day. When enabled, proposals start that day and have no end date. Any upcoming race can be selected. Credential expiry, the maximum of five selected races and owner review remain separate.

In version 2 a null history start or planning end explicitly opens that side of the period. A disabled capability is still null as a whole. Stored dates keep their original meaning. The browser continues to start workout logging requests on just the requested day. Full coaching keeps injury management separate so reading older records does not grant additional injury edits.

## Consequences

The approval form and receipts disclose broader access. New connections may share more personal information and larger planning snapshots. History summaries start from permitted data and continue across bounded scans. Revisit paging and storage if large real schedules cause delays. Older clients cannot parse open dates. [Upgrade and rollback](../development.md#open-ended-agent-dates)

## Relationships

Supersedes only the span limits in [ADR 016](016-historical-agent-access.md), the date defaults in [ADR 027](027-agent-access-lifetime.md) and the race cutoff in [ADR 036](036-races-of-one-connection.md). See [reviewed agent training](../features/agent-training.md#simpler-assistant-workflow).

[ADR 557](557-workout-dates.md) partially supersedes the fixed workout dates and independent Apply rule for new private Full coaching approvals. Earlier approvals retain these rules.
