## Problem and resulting behavior

Explain the user-facing problem and what changes.

## Verification

List checks actually run, their results, and anything not verified.

## Visual review

<!-- For UI changes by people or agents, replace this section (including its heading) with the output of pnpm ui:check.
     Check small-change warnings. Use --focus to include only the main workflows. Keep at most six images visible.
     Keep related states collapsed and retain the All captures link. Replace old previews on updates.
     Commit ui-review.json, ui-comparisons.json for interactive reviews and synthetic PNGs per screen. See docs/development.md#visual-review.
     For a non-UI PR, replace this section with “No UI changes” and the reason. -->

- [ ] Every changed screen is captured on desktop and mobile in light and dark themes.
- [ ] Existing screens, dialogs, actions and changed empty states have matching before and after views.
- [ ] Only genuinely new views appear under New feature. Unchanged empty states stay in All captures.
- [ ] Major UI features link to the mockups reviewed before implementation.

## Review notes

- [ ] Relevant specifications and user instructions match the change.
- [ ] If users or server operators will notice this change, `docs/changelog.md` describes it under **Unreleased** and includes any required upgrade steps.
- [ ] Fixtures, screenshots and logs contain synthetic data only.
- [ ] No secrets, exports, database snapshots or private configuration are included.
- [ ] Migration/compatibility and recovery implications are documented where applicable.
- [ ] Third-party code/assets have redistribution permission and required attribution.
