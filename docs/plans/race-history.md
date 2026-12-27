# Race history implementation

## Scope

[Issue #450](https://github.com/bidulelabs/athlete-panel/issues/450) covers the owner history, edition confirmation and scoped agent analysis. [The feature specification](../features/race-history.md) lists the observable behavior, boundaries and evidence.

## Verification

- `pnpm check` passed, including both TypeScript configurations, 2,430 unit tests, registry, generated contracts, skill adapters, plugin boundaries and documentation. ESLint reported warnings for complexity and length with no errors.
- `pnpm test:integration` passed 902 tests in an isolated database. The history suite also passed after extending the matching case through proposal review, Apply and undo. A same-day run without timing evidence was ambiguous. Adding the synthetic race start made the intended recording identifiable. The test verifies that applying the link leaves the result unknown.
- `pnpm build` passed. The private browser run covered 80 cases on desktop and phone, including planning, logging, matching, agent access and race history. Two phone checks used a selector that matched both the filters and the new period summary. All six race history checks passed on rerun after targeting the controls separately. These exercise keyboard navigation, retry, saved focus, both themes, the standalone agent, a race-only receipt and opening the owner link. Eight public demo connection and manual logging checks passed.
- Reviewed synthetic desktop and phone screenshots. No live Garmin credentials, personal training records or production deployment were used.

## Calendar shortcut follow-up

Moved **Open calendar** to the selected race details, including the selected race panel in Season planner. **Race history** remains in the toolbar. The production build and `pnpm check` passed again. All 16 targeted desktop and phone browser checks passed, covering race-day navigation, switching editions, links with and without a training plan, race history and both themes. Verified both placements in the local synthetic preview.

## PR review follow-up

- Read eligible events and related facts from one snapshot. Separate live checks reject revoked or expired credentials before delivery. Concurrent date and event-kind edits, revocation and independent result and activity permissions passed against real transactions in an isolated test database.
- Deduplicate each recording measurement within its source before display sorting. Tests cover a shared recording with an owner-entered time and a watch or manual duration in both sort directions.
- Verified newest-first matching, a selection with no date bounds and repeated sport edits outside the loaded calendar range. The browser test holds back the refresh to check that editing waits for the current revision, then exercises reload after a competing edit.
- `pnpm check` passed with 2,432 unit tests and no lint errors. Two independent `pnpm contracts:generate --check` runs matched the committed reference. `pnpm test:integration` passed 906 tests. `pnpm build` and 28 desktop and phone browser tests passed on synthetic workspaces.

## Coverage and actions follow-up

For [#502](https://github.com/bidulelabs/athlete-panel/issues/502), the [shared evaluator](../../plugins/race-analysis/race-history.ts) counts unique watch measurements separately from displayed times. [The synthetic acceptance scenarios](../features/race-history.md#acceptance-scenarios) cover missing, withheld, zero, duplicates and multi-page results. The owner and standalone agent reported 140 minutes from four recordings, two confirmed results and one attached GPS track. Both devices exercised keyboard return, loading, failure, retry and an absent Agent workspace. A pending result opened its exact review. Rejection left the counts unchanged and Apply counted the result once.

- `pnpm check` passed including 2,587 unit tests, standard and strict types, lint, formatting, generated references, plugin boundaries and documentation checks. Lint reported warnings.
- `pnpm test:integration` passed 1,051 checks in isolated PostgreSQL. `pnpm build` passed. The history, GPS and overview suites passed 30 Playwright scenarios across desktop and phone.
- The [Race history review](https://github.com/bidulelabs/athlete-panel/pull/505#visual-review) compares synthetic race lists, phone actions and recording selection across desktop and phone layouts. Both themes were checked.
- No live provider download, production deployment, data migration or grant change. Filtered lists continue to lead to individual workflows until coordinated actions are available.
