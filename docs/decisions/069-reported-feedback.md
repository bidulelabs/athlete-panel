# ADR 069 — Keep reported limitations with the original session

## Record

Status: proposed

Recorded on 2026-12-26. [Issue #532](https://github.com/bidulelabs/athlete-panel/issues/532) establishes the owner workflow, independence of feedback permissions and approval requirement. This record proposes the storage and projection choices.

## Context

The same effort may appear as a workout, watch recording and race. A copied answer can outlive a correction or a changed link. A race result permission must reveal neither subjective answers nor their counts.

## Decision and rationale

Store optional reports in the existing Training completion and race review JSON. Resolve an exact current link at read time. Use a dated, revisioned reference without notes. Keep the independent answer on each record if they conflict. Enable race feedback permissions only on eligible new approvals. Reuse the race history projection, review creation and audit transaction with a distinct field allowlist, evidence digest and owner confirmation.

## Consequences

No new table, provider dependency or migration is needed. Changing a source can invalidate a pending proposal. A linked reference may disappear after unlinking. Older clients cannot safely rewrite these reports. See the [feature specification](../features/reported-feedback.md), [permission tests](../../tests/integration/race-history.test.ts) and [upgrade procedure](../development.md#reported-feedback-upgrade).
