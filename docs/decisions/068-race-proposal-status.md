# ADR 068 — Derive race proposal status from Agent Bridge decisions

## Record

Status: proposed

Recorded on 2026-12-24. [Issue #499](https://github.com/bidulelabs/athlete-panel/issues/499) asks for scoped review links, truthful pending state and duplicate protection. This decision covers the lookup, permission and retry policy.

## Context

A finish can be absent while the owner already has an official result to confirm. An inbox limited to the newest 50 proposals can miss such work. One review can include races outside a connection's permitted selection. A draft may have stale evidence even when its decision is still pending.

## Decision and rationale

Use an optional version 2 status permission restricted to the submitting connection. Query the proposal, decision time, supersession, expiry and undo history in Agent Bridge. Index affected IDs, action types and submission order. Validate every target against current scopes before returning a link or cursor. Return only typed target identifiers, times and next steps. Reuse the read-only review simulator for pending evidence. Keep submissions and saved results separate. The owner sees the complete original diff.

Use the existing serialized writer and exact idempotency receipts. Reject equivalent active instructions with a generic conflict. Require deliberate revisions and fresh evidence. Require the previous rejection ID for an explicitly requested repeat. Keep decisions, including supersession and undo, behind owner confirmation.

## Consequences

The projection avoids a second mutable decision log and retains older records. Building the indexes costs disk space and time during upgrade. Evaluating a long list of pending items may cost more than reading saved results alone. Revisit batching if real archives make those reads slow. A newly connected assistant cannot see a previous connection's links. The owner can still review those drafts in Agent workspace.

See the [feature specification](../features/race-overview.md#proposal-status), [integration scenarios](../../tests/integration/race-history.test.ts) and [operational steps](../development.md#race-proposal-status-upgrade).
