---
name: athlete-panel-pr-screenshots
description: Capture, compare, verify and publish synthetic screenshots for Athlete Panel UI pull requests. Use when preparing or updating visual evidence for a new screen, changed action, dialog or shared component.
---

Read [Visual review](../../../docs/development.md#visual-review) for the commands, recipe format and publishing requirements. Use the PR's actual base branch and pushed head. For a major feature, check the prior mockup discussion before implementation.

1. Trace the visible change. Start with the page or action the reviewer should try. Include a second example when a shared control behaves differently on another surface. Cover changes to contributed controls in their host page. Let the checker identify missing routes. A broadly shared import alone does not justify capturing the whole application.
2. Commit focused JSON recipes. For renamed or relocated controls, reach the same decision on both builds with separate selectors if needed. Reserve `new` for a state that was unreachable before. Use `unchanged` only for an unaffected empty state.
3. Capture the running builds with matched synthetic data on isolated servers. Compare the same athlete, record, selection and scroll position. Check both device sizes and themes. Fix loading states, clock noise, mismatched data and clipped controls. A mockup or a private instance is never a substitute. Report any capture that remains blocked.
4. Inspect the local images and preview the proposed gallery. Favor the smallest set that explains the change. Review subtle differences and choose the primary workflows with `--focus` where needed. Keep generated PNGs in the ignored runtime directory.
5. When authorized to update the PR, publish the attachments and check the rendered description. Preserve owner-written text outside the managed section. If a partial upload or concurrent edit occurs, reread the PR and reconcile it before retrying. Refresh after a new head. For review-only requests, leave the PR untouched.

Report what was captured, what was published and what CI actually verified. The attachment check cannot tell whether the selected screen demonstrates the intended behavior.
