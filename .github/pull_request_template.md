## Problem and resulting behavior

Explain the user-facing problem and what changes.

## Verification

List checks actually run, their results, and anything not verified.

## Visual review

<!-- For UI changes by people or agents, replace this section (including its heading) with the output of pnpm ui:check.
     Check small-change warnings. Use --focus to include only the main workflows. Keep at most six images visible.
     Keep related states collapsed and retain the All captures link. Replace old previews on updates.
     Commit a separate ui-review.json and synthetic PNGs for each affected route. See docs/development.md#visual-review.
     For a non-UI PR, replace this section with “No UI changes” and the reason. -->

- [ ] Every changed screen is captured on desktop and mobile in light and dark themes.
- [ ] Existing screens include matching before and after views.
- [ ] New interactions include the main action and empty state, where applicable.
- [ ] Major UI features link to the mockups reviewed before implementation.

## Review notes

- [ ] Relevant specifications and user instructions match the change.
- [ ] If users or server operators will notice this change, `docs/changelog.md` describes it under **Unreleased** and includes any required upgrade steps.
- [ ] Fixtures, screenshots and logs contain synthetic data only.
- [ ] No secrets, exports, database snapshots or private configuration are included.
- [ ] Migration/compatibility and recovery implications are documented where applicable.
- [ ] Third-party code/assets have redistribution permission and required attribution.
