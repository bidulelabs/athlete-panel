# Recorded activity comparison verification

[Issue 535](https://github.com/bidulelabs/athlete-panel/issues/535) · [Feature specification](../features/activity-comparisons.md)

The local baseline is fac4fc52. Verification uses a disposable PostgreSQL 17 cluster, separate databases for integration and each production build, synthetic activity records and a local standalone CLI. No provider access or deployment.

- The first full run passed 1,199 integration tests and 2,923 unit tests. Documentation validation identified a missing task link and ADR status formatting. Subsequent coverage adds a final trainer power bucket, race-linked access and undo conflicts.
- Initial mobile review caught an off-screen dialog and wrapped chart labels. After correction all 16 desktop and phone cases passed, including both themes, keyboard bounds, unit changes, approval, CLI and link parity, race comparison, calendar planning and completion logging.
- The synthetic attempt resolver exercises the contract only. The benchmark owner still needs to connect real attempt references and its independent grants. The implementation PR tracks the final checks, current gallery and CI state.
