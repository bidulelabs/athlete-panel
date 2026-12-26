# Recorded activity comparison verification

[Issue 535](https://github.com/bidulelabs/athlete-panel/issues/535) · [Feature specification](../features/activity-comparisons.md)

The local baseline is fac4fc52. Verification uses a disposable PostgreSQL 17 cluster, separate databases for integration and each production build, synthetic activity records and a local standalone CLI. No provider access or deployment.

- The first full run passed 1,199 integration tests and 2,923 unit tests. Documentation validation identified a missing task link and ADR status formatting. Subsequent coverage adds a final trainer power bucket, race-linked access and undo conflicts.
- Initial mobile review caught an off-screen dialog and wrapped chart labels. After correction all 16 desktop and phone cases passed, including both themes, keyboard bounds, unit changes, approval, CLI and link parity, race comparison, calendar planning and completion logging.
- The rebuilt application passed the expanded 16 browser checks including pointer dragging and confirmed matching, plus both standalone connection approval checks. The final local check passed with 2,924 unit tests, strict types, import boundaries, generated references, skill adapters and documentation validation. Lint reported warnings. A rerun with a worker override caused test database lock conflicts. The full integration run passed 1,201 cases with the repository’s serial configuration and a fresh isolated database.
- The synthetic attempt resolver exercises the contract only. The public server revision reader matches the proposed #534 adapter. The benchmark owner still needs to connect real attempt references and its independent grants once both changes land. The implementation PR tracks the final checks, current gallery and CI state.

## Review of e809959b

- Three new tests first reproduced the incorrect equal-time distance result, its use as proposal evidence and missing stop annotations. The revised tests verify both axes, independent timed power, a conflicting source among three recordings, and two simultaneous 20 s stops spread over 1.5 s chart samples.
- The production build and `pnpm check` passed with 2,926 unit tests and lint warnings. Regenerating the registry, contracts and adapters and checking the output passed. All 1,202 integration tests passed on the isolated cluster, including linked race IDs, recording access, interval permission and sensor opt-outs.
- All 20 targeted desktop and phone cases passed, including keyboard use, both themes, the advanced options disclosure, source labels, recording picker dates, CLI hints, connection approval, race comparison, calendar planning and logging.

## Integration with 24d918bb

The regular merge preserves the review fixes and #534. The server resolver now checks real recorded attempts and comparisons in one snapshot. Training owns benchmark eligibility and revision checks. Activity Records verifies each recording and sensor. The first combined build passed the 30 targeted desktop and phone scenarios and 1,219 database cases. The final focused run passed 98 cases after tightening power coverage and limiting the records resolved for a comparison. The PR tracks publication, final checks and visual inspection.
