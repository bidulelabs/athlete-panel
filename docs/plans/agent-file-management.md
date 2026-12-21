# Agent file management

[Issue #457](https://github.com/bidulelabs/athlete-panel/issues/457) · [Specification](../features/agent-training.md#managing-selected-files)

- Implemented opt-in management of selected files, review of replacement or detachment, separate confirmation for deletion and transactional checks across all uses.
- The [integration tests](../../tests/integration/agent-files.test.ts) exercise add-only permissions, hidden uses on an undated plan, swaps, failed uploads, rejection, cleanup and concurrent reuse.
- The [browser tests](../../tests/e2e/agent-connect.spec.ts) exercise the standalone CLI, owner permission selection, private previews and review on a synthetic instance.
- No production access, deployment or private data was used.
- `pnpm check` passed including strict type checks, 2,405 unit tests and docs validation. The linter reported warnings and no errors. A first pass caught imprecise nested command diagnostics. The final schema preserves the field path and rejects an empty proposal without a cleanup request.
- `pnpm test:integration` passed all 865 tests. `pnpm build` passed. The four Playwright cases for agent PDF proposals passed on desktop and phone in both themes, including standalone cleanup and the disabled Undo action after deletion.
