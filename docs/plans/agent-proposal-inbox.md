# Agent proposal inbox

The owner requested implementation on 2026-12-13 after a workspace review. The request covers all five findings below, one writer, isolated synthetic verification and independent review before any publication. Deployment and publication are out of scope.

## Implementation and acceptance checklist

| Finding | Implemented behavior | Verification |
| --- | --- | --- |
| P1-01 | Expire at seven days in lists, counts, details, open reviews and mutations | Seven expired, zero waiting, seven readable. Check a live deadline and mixed pages. |
| P1-02 | Share the navigation poll with the open inbox | Introduce two drafts during an acknowledged review. Retain scroll, search and selection. Fail a read and retry. |
| P1-03 | Bind same-grant predecessors to the proposal digest | Apply the third revision, inspect two superseded rows, keep an unrelated same-week proposal and undo the training change. Check invalid links and races. |
| P2-01 | Date-first review, linked revisions, comparison and filtered keyset pages | Recreate 12 waiting records, seven expired, five active across two groups and 16 past. Search and page through a larger backlog. |
| P2-02 | Confirmation and atomic rejection of selected IDs | Confirm ten, retain an independent proposal, recover from failure, restore keyboard focus and verify persisted outcomes. |

[Feature specification](../features/agent-training.md#proposal-inbox) · [Design decision](../decisions/040-proposal-inbox.md) · [Upgrade](../development.md#proposal-inbox-upgrade)

## Verification record

The [integration suite](../../tests/integration/proposal-inbox.test.ts) exercises the lifecycle on disposable PostgreSQL. The [browser scenarios](../../tests/e2e/agent-inbox.spec.ts) run against the built application, including 1440 × 900, 390 × 844 and 320px widths, light and dark, keyboard and touch. The delivery report records exact candidate hashes, test outcomes, screenshots, independent reviewer verdicts and any repairs outside the source tree.
