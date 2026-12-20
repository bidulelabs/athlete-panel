# Races workflow audit execution record

The audit and the implementation started from `d1c32140`. The [course analysis](../features/race-analysis.md) and [race preparation](../features/race-preparation.md) specifications define the behavior. The [workflow tests](../../tests/e2e/races-workflows.spec.ts) and [review tests](../../tests/e2e/race-review.spec.ts) exercise the fixes.

## Implementation

| Finding | Change | Regression check |
| --- | --- | --- |
| R01 | Keep the unsaved course editor and revision while switching tabs. Guard race and workspace navigation. | Split a section, change terrain, cancel leaving, fail a save, retry, reload and discard. Confirm both drafts together. |
| R02 | Ask for a Preparation save before another edit to the same plan. | Keep scenario creation available. Save a briefing and nutrition, reload and check both. Retain the existing cross-tab revision check. |
| R03 | Allow explicit course confirmation for an unreviewed race even when the plan has no strategy. | Start with a target or gear only, add a first course, confirm, start Review and replace the course. The frozen review stays readable. |
| R04 | Offer only briefings when copying into Road. | Ignore food-only sources, preserve saved nutrition and undo the copy. Trail keeps its usual choices. |
| R05 | Show the year in the selector and accessible names. | Check three editions, priorities and each Calendar link. |
| R06 | Bring the opened Preparation heading and first controls into view after the other section closes. | Open Nutrition from Scenarios by keyboard and touch in both themes. |
| R07 | Explain moving time and manual overrides consistently. | Import an hour of movement with a ten-minute pause and replace the duration with 65 minutes. |
| R08 | Omit plan comparisons and frozen-plan notices for result-only reviews. | Save a 27-minute result, reload with a proposal waiting and compare with the existing planned and watch-linked cases. |
| R09 | Announce saved non-race events with a dated Calendar link. | Save Goal and Other, retain the race selection, then cancel a fresh dialog. |
| R10 | Stack same-day pins on the shared timeline. | Check horizontal alignment, vertical separation, focus order and the selected race. |
| R11 | Label planned and taken servings separately. | Check unknown, zero and fractional amounts at 320 px. |

## Local verification

All data was synthetic. Browser and integration checks used disposable, separate databases on a local PostgreSQL 17 cluster. The production web and worker builds and repository checks passed, including both TypeScript configurations, 2,381 unit tests, documentation validation and the generated-file and plugin boundary checks. All 842 integration tests passed.

The broad Chromium run covered every race suite and draft navigation on desktop and emulated mobile. It passed 477 of 478 cases. One desktop test for an invalid upload success response saw a normal saved response. The isolated replay passed all 36 cases, including all four uncertain upload responses on both layouts. The cause of the one missed interception was not established.

Visual inspection covered both themes, the Nutrition heading under the phone header, the course confirmation, Road copy choices, event feedback, stacked pins and the narrow fueling layout. The dark-theme inspection prompted a stronger dashed outline for pins without priority.

After the contrast and result-only wording adjustments, the rebuilt application passed all 46 focused desktop and phone cases. These covered all eleven fixes, the shared timeline in Training plans and Races, reviews with and without a plan, and the uncertain upload responses.

Independent review found four more paths to cover. Race switching waits for a pending save, the race card respects an unsaved Preparation draft, and copying or undoing past efforts advances only a matching terrain revision. Course confirmation wraps long GPX names on a narrow phone. The workflow tests cover the four cases, including a real second-tab terrain edit.

The independent reviewer checked the fixes and found no remaining blocker. On the final build, all 38 workflow and result-only cases and 66 related regression cases passed across desktop and phone layouts. The repository checks passed again with 451 lint warnings and no errors. The full integration suite ran before these client-only follow-ups.

No ownership, public schema, permission, migration or training calculation changed. No deployment, live provider, physical device or screen reader was involved.
