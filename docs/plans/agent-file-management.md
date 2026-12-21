# Agent file management

[Issue #457](https://github.com/bidulelabs/athlete-panel/issues/457) · [Specification](../features/agent-training.md#managing-selected-files)

- Implemented opt-in management of selected files, review of replacement or detachment, separate confirmation for deletion and transactional checks across all uses.
- The [integration tests](../../tests/integration/agent-files.test.ts) exercise add-only permissions, hidden uses on an undated plan, swaps, failed uploads, rejection, cleanup and concurrent reuse.
- The [browser tests](../../tests/e2e/agent-connect.spec.ts) exercise the standalone CLI, owner permission selection, private previews and review on a synthetic instance.
- No production access, deployment or private data was used.
- `pnpm check` passed including strict type checks, 2,409 unit tests and docs validation. The linter reported 482 warnings and no errors. A first pass caught imprecise nested command diagnostics. The final schema preserves the field path and rejects an empty proposal without a cleanup request.
- `pnpm test:integration` passed all 880 tests. `pnpm build` passed. The four Playwright cases for agent PDF proposals passed on desktop and phone in both themes, including standalone cleanup and the disabled Undo action after deletion.
- After merging the race-recording changes, a follow-up run passed 74 checks across file proposals, workout files, race efforts and race matching. This includes the additional regression that rejects cleanup mixed with a race recording proposal.
- Added checks for workout and plan copies retaining a preparation attachment, the saved label on a removed exercise, file contents after blocked cleanup, and validation of empty command lists. The standalone command schemas require a command. An empty list requires an explicit cleanup request in a proposal.
