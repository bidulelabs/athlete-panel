# 559. Bind Apply to the latest reviewed workout matches

## Record

Status: proposed
Recorded on: 2026-12-27
Status basis: [Issue #559](https://github.com/bidulelabs/athlete-panel/issues/559) calls for explicit owner choices and one atomic approval. The proposed review cache keeps the latest owner choice valid across tabs. The [integration tests](../../tests/integration/workout-matches.test.ts) exercise invalidation and retry. The storage decision remains open for maintainer approval.

## Context

A proposal can correct the sport of a manual result, offer two Garmin activities for that result and shorten another workout. The owner might choose the first recording in one tab and then skip the match in another. Both choices could still be compatible with unchanged training data. An individually valid proof for the first choice would allow an outdated approval.

## Decision and rationale

Keep the submitted commands and target revisions immutable. Agent Bridge validates the authorized edits before asking Training for candidates against the final sport. Each review replaces the previous proof. A [short-lived record](../../plugins/agent-bridge/migrations/009-workout-review.sql) holds only the proposal ID, the latest review digest and its expiry. An incomplete preview clears any previous approval proof. The candidate choices remain with the owner.

Under the domain lock, recheck the grant and sources, replay the authorized edits, append only the selected ordinary links and compare the entire result with the latest review. Keep the original audit records for Undo and send a separate receipt with one row per logical action. A retry of a successful Apply uses the existing idempotency record.

## Consequences

The [integration scenarios](../../tests/integration/workout-matches.test.ts) exercise a changed selection, a skip, an interrupted response retried with the same key and competing approvals. The correction and link share one workout revision. An intervening edit prevents an unsafe partial Undo.

Review now writes a small amount of temporary metadata. Apply and Reject remove it, and later reviews prune expired records. Opening a second review can require refreshing the first tab. Reconsider per-proposal invalidation if independent drafts for multiple owners are introduced.

## Relationships

This extends [durable proposal review](009-durable-proposal-review.md) and relies on [scoped workout dates](557-workout-dates.md).
