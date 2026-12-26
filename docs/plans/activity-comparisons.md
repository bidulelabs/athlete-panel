# Recorded activity comparison verification

[Issue 535](https://github.com/bidulelabs/athlete-panel/issues/535) · [Feature specification](../features/activity-comparisons.md)

The local baseline is fac4fc52. Verification uses a disposable PostgreSQL 17 cluster, separate databases for integration and each production build, synthetic activity records and a local standalone CLI. No provider access or deployment.

- The first full run passed 1,199 integration tests and 2,923 unit tests. Documentation validation identified a missing task link and ADR status formatting. Subsequent coverage adds a final trainer power bucket, race-linked access and undo conflicts.
- Initial mobile review caught an off-screen dialog and wrapped chart labels. After correction all 16 desktop and phone cases passed, including both themes, keyboard bounds, unit changes, approval, CLI and link parity, race comparison, calendar planning and completion logging.
- The rebuilt application passed the expanded 16 browser checks including pointer dragging and confirmed matching, plus both standalone connection approval checks. The final local check passed with 2,924 unit tests, strict types, import boundaries, generated references, skill adapters and documentation validation. Lint reported warnings. A rerun with a worker override caused test database lock conflicts. The full integration run passed 1,201 cases with the repository’s serial configuration and a fresh isolated database.
- The synthetic attempt resolver exercises the contract only. The public server revision reader matches the proposed #534 adapter. The benchmark owner still needs to connect real attempt references and its independent grants once both changes land. The implementation PR tracks the final checks, current gallery and CI state.
