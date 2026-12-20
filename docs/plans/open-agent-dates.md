# Agent connection dates · 2026-12-16

## Scope and authority

The owner requested that Agent workspace remove both date selectors and allow all prior history and future proposal dates by default, including dates beyond the previous server limits. [Decision](../decisions/044-open-agent-dates.md) · [Feature](../features/agent-training.md#simpler-assistant-workflow)

Implementation choices include the shared approval day, nullable endpoints, calendar-aligned history scans and keeping the injury management default and specific workout requests separate. Agent Bridge 2.30 and contracts 2.47 update the composition, generated reference and downloadable instructions together. No migration rewrites stored grants or proposals.

## Local verification

Followed the [local verification guide](../development.md#verification) on 2026-12-16 with synthetic fixtures only. No private instance or deployment.

- `pnpm check` passed, including 2,187 unit tests, both type checks, generated files, skill adapters, package boundaries and documentation. ESLint reported 419 warnings and no errors. The first run exposed a coaching guide assertion that assumed approval always ended on race day. The updated test covers open dates and older grants ending on race day.
- The history integration fixture starts empty, imports records as far back as February 2012 after approval and checks 179 distinct months through December 2026. A prior-day proposal is refused. A January 2041 workout stays pending until the owner reviews and applies it.
- `pnpm test:integration` passed all 733 cases across 46 files. `pnpm build` succeeded for the web app, downloadable CLI and worker.
- Playwright passed 82 desktop and phone cases on the private test fixture, covering approval, legacy grants, race preparation, review and logging in both themes. After consolidating history availability queries, the rebuilt app passed all six history cases again and four additional public demo cases with the one-hour lifetime.
- Inspected the [archived desktop and phone screenshots](https://github.com/bidulelabs/athlete-panel/tree/d1c32140d3150f78b29ed7aa784ab1d95a81796a/docs/images/open-agent-dates) in light and dark mode. The general approval form has one duration selector, shows the history and proposal periods in words, and retains exact dates in the details and receipt.

## Review follow-up · 2026-12-17

Reproduced both examples from [PR 404](https://github.com/bidulelabs/athlete-panel/pull/404) before the fixes. A summary requested from year 1 began there even on an empty account. Selecting a race after broadening a workout request left both proposal dates on the workout day.

- Summary queries now skip the period before the first permitted record or coverage window. The [integration test](../../tests/integration/agent-history.test.ts) checks empty history, an explicit early date, a gap between imports and pagination from the effective start.
- Selecting a race temporarily uses general proposal dates. The [browser test](../../tests/e2e/agent-race-plans.spec.ts) checks the warning for a past workout, restoration on deselection, approved dates, race visibility and continued exclusion of history and race lessons.
- Renamed the anniversary helper to `yearBeforeInclusive`. Added [unit tests](../../tests/unit/history.test.ts) for the logging limit around leap day and for old workout dates, feedback and injury progress with private notes excluded.

The corrected build passed `pnpm check` (2,191 unit tests, 419 lint warnings and no errors), all 733 integration tests and `pnpm build`. Playwright passed all 54 desktop and phone cases in the connection, history, race plan and workout logging suites on a fresh synthetic database.

After incorporating [approval code prefill](https://github.com/bidulelabs/athlete-panel/pull/403) from main, local verification passed again with 2,204 unit tests, 733 integration tests, the production build and 64 Playwright cases including the public demo. The [CI dependency check](https://github.com/bidulelabs/athlete-panel/actions/runs/49993349450/job/154102030655) flagged Vite 8.3.5 in the Vitest dependency tree. The lockfile now resolves Vite 8.3.7 and its required dependencies. Direct dependencies and CI rules are unchanged.
