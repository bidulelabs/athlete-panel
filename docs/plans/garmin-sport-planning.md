# Garmin sport planning execution record

## Scope and authorization

The owner requested Garmin group/subgroup planning, expanded workout prescriptions and recorded activity detail on 2026-10-28. Product scope is defined in the [feature specification](../features/garmin-sport-planning.md) and [decision 011](../decisions/011-garmin-sport-hierarchy.md). Existing product architecture and design conventions remain authoritative. Production access and deployment are not performed by this task.

## Implementation

Shared catalog/identity, strict link validation, rest days, planned elevation, exercise prescriptions, completion notes, 20,000-character narrative, agent redaction, Garmin recorded metrics and in-place reimport enrichment are implemented in the owning contracts/plugins. Existing weekly details gain group/subgroup breakdowns; no new trends route or SQL migration is added. Composition and contract references are regenerated.

## Verification

Completed locally on 2026-10-28 using synthetic fixtures only:

- `pnpm check`: formatting, lint (advisory complexity warnings, no errors), registry/contract/skill synchronization, plugin boundaries, both type checks, 177 unit tests and documentation checks passed.
- `pnpm test:integration`: 114 PostgreSQL integration tests passed on isolated localhost `_test` storage. Tests include annotation-preserving history enrichment, subgroup correction rollback, and hidden exercise-instruction protection.
- `pnpm build`: Next.js application and worker build passed. Final check/build used Node 24; the deployment image remains pinned to Node 22 and was not rebuilt or deployed in this task.
- Relevant Playwright suites cover sport planning, workspace, workout inspector, weekly summary and proposal review: 38 distinct scenarios passed across desktop/mobile, with 2 intentional device-specific skips. Both themes, kg/lb editing, linking annotations, rest controls, filters and summaries were exercised. Changed label/table selectors were updated and their failed cases rerun successfully.

Live-provider verification, image deployment and backup/restore rehearsal for this new release remain unperformed. No production credentials or provider data were used. The catalog is a pinned recorded response, not a fresh authenticated taxonomy fetch; unknown or conflicting metadata remains unresolved.

## CI rehearsal follow-up

PR #47 exposed a stale version pin in the hosted rehearsal: its synthetic owner plugin copied the cycling/sleep manifest at version 1.1.0 while its composition entry still required 1.0.0. Local reproduction failed with `Version pin mismatch: owner-example`. The fixture now pins the version from the copied manifest; production version validation remains unchanged.

Follow-up verification on 2026-10-28 passed: registry generation for the actual synthetic upgrade candidate, all 20 hosted-controller tests, a Node 22 runtime image build, and both complete hosted rehearsals (source rebuild and registry image). Each rehearsal verified upgrade, interruption after commit, resume, backup recovery and restoration into an empty replacement cluster, then removed its disposable services, volumes and state. These local synthetic checks do not constitute production deployment or real off-host recovery acceptance.

The subsequent publication-security failure was reproduced with the pinned Gitleaks 8.30.1 image: all seven findings were public `typeKey` values in the Garmin catalog, not credentials. The scanner configuration now extends the default rules with an exception restricted to those exact values, field lines and catalog path; CI loads it explicitly. The complete locally reachable history then reported zero findings. Seven synthetic negative controls still triggered, covering unknown credential-like type keys, other fields, adjacent credentials, other paths and a provider-specific token rule. All 24 security tests passed. No history rewrite or broad file exclusion was used.

## Deployment and rollback

Deploy through the documented [upgrade procedure](../development.md#coordinated-upgrades-and-plugin-activation) only after operator authorization. Existing activity records gain authoritative classifications and recorded metrics through the normal historical reimport described in the [sport contract upgrade guidance](../development.md#garmin-sport-contract-upgrade). A rollback after new classifications/fields are saved may need the matched pre-upgrade backup.

## Design review

The Impeccable finish reviewer inspected all 20 synthetic captures in `.runtime/sport-review/{desktop,mobile}-{dark,light}-{editor,exercises,inspector,activities,summary}.png`. The follow-up review marked all three requested fixes resolved: recorded values precede planned values in the sport table, mobile filter arrows sit inside their controls, and [PRODUCT.md](../../PRODUCT.md) describes the expanded sport editor. Its **ship** disposition is limited to those three fixes; it is not deployment approval or a broader accessibility certification.

The documenter checked the training editor, exercise editor and inspector styles, activity page and styles, weekly summary and styles against the [feature specification](../features/garmin-sport-planning.md), product context, [DESIGN.md](../../DESIGN.md) and [design sidecar](../../.impeccable/design.json), and sampled the mobile light activity and desktop dark summary captures. This ordinary extension preserves the graphite/near-white palette, orange actions, shared controls, compact desktop planning and phone review/logging conventions. No new shared visual rule is warranted; DESIGN.md and its sidecar remain unchanged.

The existing detector report at `/tmp/athlete-panel-design-detection.json` contains six advisory findings for pre-existing typography and radius values in `plugins/calendar/weekly-summary.css`. They remain outside this extension's fix scope, unmodified and not adopted as new system rules. The documenter did not rerun the detector.

## Recorded exercise loads, 2026-12-02

Implemented and verified locally for [issue #194](https://github.com/bidulelabs/athlete-panel/issues/194). The [feature specification](../features/garmin-sport-planning.md#recorded-strength-loads) and [agent permissions](../features/agent-training.md#strength-log-proposals) cover manual logging, grant approval, matching a workout by its performed date, and per-exercise review.

- Repository checks passed, including type checks, generated contracts and skill adapters, plugin boundaries, 1,026 unit tests and documentation validation.
- All 400 integration tests passed on an isolated local PostgreSQL 17 cluster. Scenarios included an automatically linked synthetic Garmin activity, a later provider correction, redacted partial-workout reasons, stale revisions, independent scheduled/performed dates, retries and undo.
- The production web and worker builds passed after rebasing onto the [Next.js 16.4.6 update](https://github.com/bidulelabs/athlete-panel/pull/191).
- All 48 Chromium checks in the strength-log proposal, sport planning, agent connection, edit conflict and proposal review suites passed on desktop and emulated phone. The scenarios covered manual and linked sessions, equipment details, and the difference between bodyweight and an unlogged exercise. They also checked the applied workout in both themes. [Desktop proposal in dark mode](../images/strength-logs/review-desktop-dark.png) · [Phone logging in light mode](../images/strength-logs/log-phone-light.png)
- Deployment to the private instance is pending. Activation and matched-backup rollback are covered by the [upgrade guide](../development.md#recorded-strength-loads-upgrade).

### Pull request review

The rebase incorporated the shared unlink confirmation and the new agent connection defaults. Correcting an imported activity’s sport can also unlink its workout. Both confirmation paths warn when the workout has recorded weights. [Unlink dialog](https://github.com/bidulelabs/athlete-panel/pull/178) · [Agent connection defaults](https://github.com/bidulelabs/athlete-panel/pull/180) · [Activity sport corrections](https://github.com/bidulelabs/athlete-panel/pull/183)

The permission regression initially reproduced a completed workout exposing stored exercise IDs to a grant without strength logging. The corrected projection passed tests for generated and stored IDs, including a grant covering only the scheduled day. Separate tests verified the scheduled history date and undo for a combined weight and effort edit, and preservation of historical weights when an older client submits ambiguous exercise names. [Permission and history tests](../../tests/integration/agent-strength-logs.test.ts) · [Exercise identity tests](../../tests/unit/strength-loads.test.ts)

Repository checks passed with 1,029 unit tests. All 404 PostgreSQL integration tests and both production builds passed. Across nine Chromium suites, 73 desktop and phone tests passed. One mobile run was skipped by design because its desktop counterpart exercises both viewport sizes. Both themes showed the recorded-weights warning after a weight was logged and omitted it before logging. [Desktop unlink in dark mode](../images/strength-logs/unlink-desktop-dark.png) · [Phone unlink in light mode](../images/strength-logs/unlink-phone-light.png)

After integrating activity sport corrections, local checks passed with 1,032 unit tests, 413 PostgreSQL integration tests and both production builds. All four sport-correction browser cases passed after the fixture read the linked workout’s saved revision. Desktop and phone checks in both themes confirmed that **Unlink and save** warns about a recorded bodyweight exercise and omits the warning when the workout has no logged weights. [Sport-correction browser cases](../../tests/e2e/activity-sport.spec.ts)
