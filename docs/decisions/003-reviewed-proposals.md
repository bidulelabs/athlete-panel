# ADR 003: scoped proposals with owner application

## Record

Status: accepted
Recorded on: 2026-10-24
Status basis: the owner's approved implementation plan explicitly requires read/propose-only agent credentials and application of an exact reviewed proposal. [Execution record](../plans/mvp-execution.md).

## Context

An external harness can assist training and create source plugins, but should not silently change completed training, private settings or production deployments. Query results may change between export and review.

## Decision and rationale

Use bounded expiring grants, runtime schemas shared with manual edits, immutable stored expanded changes and digests, context-query freshness, expected revisions, atomic application, idempotency and conflict-aware whole-batch undo. Only owner sessions apply. Context excludes ordinary notes unless selected and never includes credentials/raw provider payloads/GPS.

The owner subsequently approved a simplified connection flow on 2026-10-24: a CLI command opens authenticated browser approval and stores the credential automatically. This changes credential setup, not read/propose-only permissions or owner review. The implementation uses temporary pairing requests with a matching terminal code; credentials remain outside browser URLs and model conversations.

## Consequences

- Expected benefits: exact review, consistent deterministic validation and recoverable domain edits.
- Costs: stale proposals must be rebuilt; whole-batch undo can be blocked by later edits. The owner-chosen harness has its own data/model-service boundary.
- Reconsider when: a separately approved unattended workflow defines narrower operations and explicit risk limits.

## Alternatives

Embedded model orchestration, unrestricted agent SQL and autonomous owner-equivalent tokens are excluded. MCP transport is deferred; CLI and versioned HTTP adapters provide the initial integration.

## Amendment

[ADR 009](009-durable-proposal-review.md) supersedes grant-expiry coupling and mandatory replacement for context-only changes. Other permissions, immutable edits and atomicity remain in force.

On 2026-12-02 the owner requested an opt-in for proposals to record exercise loads on completed workouts. The grant limits these changes to the performed dates. Training stores them as athlete-reported facts and the existing owner review, atomic application and undo govern each proposal. [Issue #194](https://github.com/bidulelabs/athlete-panel/issues/194) · [Feature and verification](../features/agent-training.md#strength-log-proposals)

On 2026-12-03 the owner requested full workout logs on new planning approvals. The connection stores the requested action and performed day as a suggestion. The owner selects the final access. A separate optional grant field preserves the meaning of older weights-only grants. Completion and recorded sets reuse the training command engine, proposal review and undo. [Issue #198](https://github.com/bidulelabs/athlete-panel/issues/198) · [Verification record](../plans/workout-log-proposals.md)

On 2026-12-16 the owner approved [prefilling the pairing code](../features/agent-training.md#standalone-agent-setup) to avoid retyping it. A complete link can be forwarded, so the approval form asks the athlete to compare the displayed code with the original conversation or terminal. The owner still approves the scope explicitly. The temporary code travels in the URL fragment and the CLI keeps the grant credential private. [Verification record](../plans/standalone-agent.md#prefilled-approval-codes)
