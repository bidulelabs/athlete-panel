# Require fresh agent approvals after the role cutover

## Record

Status: accepted for the [owner-approved cleanup](../plans/agent-role-cleanup.md#release-decision). This supersedes the compatibility and conversion provisions of [agent roles](agent-roles.md), [renewal](560-connection-renewal.md) and [Full coaching defaults](050-full-coaching-defaults.md). See the [execution record](../plans/agent-role-cleanup-execution.md) for upgrade evidence.

## Context

Previous connections include bespoke exclusions, logging-only approvals, direct grants, demos and earlier role decisions. Translating these into three roles can silently expand access to private notes, heart rate or route coordinates. Retaining separate readers and renewal paths also requires every operation to distinguish multiple generations of authority.

## Decision and rationale

[Migration 011](../../plugins/agent-bridge/migrations/011-retire-previous-connections.sql) runs once in the existing journal. Under coordinated maintenance it revokes every earlier agent grant, cancels pending and approved handoffs and clears temporary access state. Original approvals, immutable proposal evidence, decisions and changes stay available for history and undo. Restore independently closes all restored access, including pairings from backups made after migration.

Only a fresh browser approval issues a credential. The server validates current terms, mode, role and new selections before projecting access. New approvals never inherit prior choices. Future tools within the disclosed role terms use that projection. A new class of data or authority requires the owner's fresh decision. A role change requires a new pairing. Renewal extends expiry only.

## Consequences

The operator installs the release on the server. Each agent must reconnect once per instance. Signed client updates cannot approve access. A coach reviewing a hill session can use the permitted readings and coordinates under the new grant and propose a log, which the owner reviews. Earlier proposals stay unavailable even if the same coach reconnects. A subsequent ordinary release or restart keeps the new approval.

Historical decisions with missing or different coverage cannot establish a change in evidence. Preserve the recorded basis. Do not query a broader grant to reconstruct the old selection.

## Alternatives

Maintaining the earlier compatibility layer keeps old credentials active and makes every policy change depend on legacy defaults. Automatic promotion can expand authority without consent. Both conflict with the approved cutover.
