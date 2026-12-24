# ADR 067 — Scope published race evidence to an owner-selected competitor

## Record

Status: proposed

Recorded on 2026-12-24. [Issue #498](https://github.com/bidulelabs/athlete-panel/issues/498) requests separate classifications, evidence and owner-reviewed drafts. This extends [decision 056](056-race-results.md) for a single edition. The implementation and tests are available for review.

## Context

A results page can contain several events and hundreds of runners. A public URL or a similar name alone cannot identify the athlete. Sharing ordinary result metrics should never grant access to new personal identifiers. Results can exist without a watch or plan.

## Decision and rationale

Store the owner's selection on the Training event. Bind it to the race name, date, specific variant, optional edition ID, organizer or directory and public runner reference. Confirming the selection can precede a first review without creating a result. Append only changed or explicitly reattributed facts to the Training review with revision, source and dates. Use the same change history for approval and undo. Keep prior categories unlabelled when their meaning is unknown.

Introduce an optional published evidence grant under structured results. Scope reads and preflight to current visible facts. Check exact identity and revision at submission and replay on owner review and application. The owner confirms conflict choices. A human or separately authorized agent supplies facts. Athlete Panel never opens the page automatically.

## Consequences

The owner can compare current and earlier assertions without a second result record. Confirming runner identity adds a step, and source history grows with corrections. A later change on a remote page is detectable only when someone checks that page again. Reconsider storage if we need separately synchronized editions or evidence retention controls. See [field behavior and verification](../features/race-results.md#published-results) and [rollback](../development.md#published-results-upgrade).
