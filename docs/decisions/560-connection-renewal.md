# 560. Renew the verified connection without replacing its scope

## Record

**Superseded in part by [the one-time connection reset](agent-connection-reset.md).** Earlier approval, compatibility and conversion rules below describe the previous model. All pre-upgrade credentials end. Fresh approvals use current role terms and renew expiry only.

Status: accepted for new private connection defaults and owner-directed renewal of unchanged access. On 27 December 2026 the owner approved the [issue 560 design](https://github.com/bidulelabs/athlete-panel/issues/560) and requested Phase 2 implementation. [Execution record](../plans/connection-renewal.md)

## Context

An athlete checking the next workout in another conversation needs to know whether a previous connection still covers the work. Pairing again for routine corrections can restore an excluded permission if the athlete assumes today's preset matches a previous choice.

## Decision and rationale

Start general private approvals at 30 days. Show the selected term and the exact expiry at review. Keep shorter options and individual exclusions. Offer one-day logging on an explicit log request. The owner simplified the general connection screen during [PR 562](https://github.com/bidulelabs/athlete-panel/pull/562) review to avoid a second way to select the same logging scope. A saved credential on the same origin can check its current access after the pairing window closes.

Only the signed-in owner can add a term to an active verified pairing. Show the resulting time before the action and update only the expiry under lock. The implementation allows one advance term at a time. An owner review identifies the credential, scope, term and current expiry. A stale review cannot add a second term or renew a different grant. An expired or disconnected credential requires new pairing. A date change or a new access request requires a separate owner decision.

## Consequences

The same bearer credential remains usable for longer, including by anyone who copied it. Disconnect it promptly if compromised. Earlier grants retain every saved boundary and exclusion. Renewal may keep the existing planning snapshots longer. The seven-day proposal deadline and destructive-action confirmations still apply. [Upgrade and rollback](../development.md#connection-renewal-upgrade)

## Relationships

Partially supersedes the general private browser default and lifetime in [ADR 027](027-agent-access-lifetime.md). Preserves [ADR 044](044-open-agent-dates.md) and [ADR 557](557-workout-dates.md) for effective dates. See [renewing a connection](../features/agent-training.md#renewing-a-connection).
