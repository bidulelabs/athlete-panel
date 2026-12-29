# 075. Keep verification independent of visual review

## Record

Status: accepted. Recorded on 2026-12-29. The owner approved retiring the gallery and removing its required check after [PR #570](https://github.com/bidulelabs/athlete-panel/pull/570). The [execution record](../plans/ci-cleanup-execution.md) documents the rule comparison and [three passing checks](https://github.com/bidulelabs/athlete-panel/actions/runs/52459224830). This decision covers the review process and required checks. Reduced test coverage remains an experiment.

## Context

Updating a screenshot gallery previously required PR edits, publication tooling and test output even when the functional checks passed. An edit missing the required job names [blocked an earlier PR](https://github.com/bidulelabs/athlete-panel/pull/523).

## Decision and rationale

Require the GitHub Actions checks `verify`, `publication-security` and `container-installation`. Each edit gets its own fresh verification. Keep it independent of the run for a push. Contributors [review synthetic UI flows](../development.md#visual-review) and retain failure diagnostics. No gallery publication is required.

## Consequences

The workflow needs no access to PR bodies, rulesets or prior verdicts to select its tests. Edits can still cost a full run. Revisit shorter runs only after matching the relevant controls, detecting deliberately introduced regressions and measuring savings. Keep release checks and the manual full path independent of any PR optimization.
