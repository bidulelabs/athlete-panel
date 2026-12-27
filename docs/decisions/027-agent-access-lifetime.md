# 027. Grant external agents up to 30 days of access to fixed dates

## Record

Status: accepted

Recorded on 2026-12-02. The owner requested the connection defaults on 2026-12-01 and approved the fixed-date and snapshot-retention clarifications during review on 2026-12-02. [Execution record](../plans/mvp-execution.md#agent-access-review) · [PR review](https://github.com/bidulelabs/athlete-panel/pull/180#pullrequestreview-6147031360)

## Context

Agent credentials previously defaulted to one hour and expired within 24 hours. An owner who wanted to work with an assistant over several days had to approve a new connection each day.

## Decision and rationale

Default new credentials to seven days from issuance and allow up to 30 days. Owners can still choose a shorter duration or revoke access early. A longer lifetime lets an assistant return to the same approved work over several days. The browser initially offers the past calendar year for history and the next 12 weeks for proposals. Approval stores the inclusive dates the owner saw. Extending either range requires another approval. [Feature specification](../features/agent-training.md#simpler-assistant-workflow)

## Consequences

A credential can be used for longer, including by anyone who obtains it before expiry or revocation. The approved dates, categories and note permissions still apply to every read. A submitted proposal has its own seven-day review deadline.

Longer-lived grants can accumulate more planning snapshots. Each distinct planning digest read under a grant adds one bounded, redacted snapshot. Repeated identical reads reuse it. A draft in progress can cite an older digest even before any proposal references it. Keep those snapshots until revocation or the first worker cleanup after expiry. Submitted proposals keep their own copies. [Planning-read decision](019-planning-read-baseline.md)

Reconsider earlier pruning if measured storage growth warrants a shorter draft lifetime. That policy would need to specify when an assistant must reread the context before submitting. [Storage measurement](../plans/mvp-execution.md#agent-access-review)

## Relationships

[ADR 560](560-connection-renewal.md) supersedes the general private browser duration default and allows the owner to renew unchanged active access.

- [ADR 044](044-open-agent-dates.md) supersedes the browser date defaults for new general approvals.

[ADR 557](557-workout-dates.md) partially supersedes the fixed workout dates and independent Apply rule for new private Full coaching approvals. Earlier approvals retain these rules.
