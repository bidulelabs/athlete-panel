# Feature: Adaptive coaching

## Purpose and scope

The athlete requested a simpler approval workflow and continuity across conversations on 14 December 2026. A separate assistant interprets the shared evidence. Athlete Panel owns consent, review, persistence and undo. See [reviewed proposals](agent-training.md).

## Intended behavior

Private Full coaching on a new connection starts with [race proposal status](race-overview.md#proposal-status) enabled when Race analysis is available and the owner shares eligible actions. Profile selection and reset use the same preset. Opting out keeps the underlying rights unchanged. Prior grants, the demo, workout logging and narrower defaults acquire no permission. The approval screen, receipt and Connected agents show the connection-only limit.

Choose **Analyse** for historical review, **Plan** to add proposals including phases, goals and logs, or **Full coaching** to add follow-up. New private general approvals start with Full coaching and seven days of access. [Workout dates](agent-training.md#workout-dates) include past and future training by default, with new shared records through each local day. A selected race leaves these dates unchanged. **Limit workout dates** restricts shared history and workout proposals. Plan keeps proposals from the approval day onward. **Customize permissions** exposes the individual switches, dependent controls and reset. One-day logging starts with the requested action, weights and day. Broader access requires a deliberate choice.

The [Full coaching rule](../decisions/050-full-coaching-defaults.md) applies to every new Agent Workspace permission. Enable it when available on a new Full coaching approval, when switching back and on **Reset to recommended permissions**. Show the actual scope before approval. Apply plugin availability, demo restrictions, dates and owner selections first. Stored grants never inherit new permissions. Analyse, Plan and logging requests keep their narrower defaults.

Full coaching includes both sets of private notes, a separate one-year injury period through today and, on private instances, PDF and image proposals. The [full file library](agent-training.md#full-file-library) and management proposals start enabled. The assistant can download active originals including future additions. Turning library access off allows the owner to share selected metadata instead. Choosing a file then enables [management proposals](agent-training.md#managing-selected-files) for that selection. Turning management off keeps it off through file changes until a preset is selected or reset. Reset clears selected files and restores the profile’s library default. Permanent deletion still requires separate owner confirmation.

With Race analysis enabled, Full coaching preselects up to five eligible races in date order, starting today. **Prepare a race** shares their plans, course summaries, rehearsals and the nutrition profile. Advanced options include past lessons, nutrition setting proposals and sharing and proposing scenarios. Clearing all races removes race preparation access. The separate permission to propose race and goal events stays independent. Planning stays open after the race. Approval fixes the upcoming preparation IDs. Later races never join that preparation list automatically.

New private Full coaching approvals with workout dates and shared training and activities enable [Garmin workout match proposals](agent-training.md#garmin-workout-matches) on opening, profile selection and reset. The owner can turn this off independently. Existing approvals, narrower profiles and public demos gain no access. The owner selects the recordings in review.

On private instances with Activity Records and shared activities, Full coaching includes [comparison of recorded activities](activity-comparisons.md) and power, heart rate and cadence averages for recordings within the shared dates. This applies to new approvals, profile selection and reset. The owner can restrict recordings and sensors. The summary, receipt and Connected agents report the actual scope. Existing approvals, narrower defaults and the public demo gain no access. Race-linked recordings also require the relevant race permissions.

When Race analysis and recorded activities are available on a private instance, new Full coaching approvals include [recording coverage](race-recording-data.md), interval comparisons, [recorded splits and terrain](race-splits.md), separate heart rate and cadence coverage and separate interval and split sensor averages within shared race history. Reset or reselect Full coaching to restore these defaults. Clearing an analysis option removes only its dependent averages. Clearing recording analysis removes both options and all recording sensor access. Existing approvals keep their original limits. Reads cannot fetch or edit provider records.

[Published results](race-results.md#published-results) add a separate `raceResults.published` choice under structured results. New private Full coaching approvals with Race analysis preselect it initially, on profile reselection and on reset. It shares selected competitor references, source links, classifications and statistics only for shared races. The owner can uncheck this without losing manual result drafts. Previous grants, narrower profiles, disabled plugins and demo restrictions remain unchanged. The summary, receipt and Connected agents report the actual selection.

Eligible new private Full coaching connections with Race analysis also enable [Manage past races](agent-training.md#past-race-creation) for all races in the proposed date range from January 1 through yesterday, limited to shared history. No eligible earlier day means no default. Reset and profile reselection restore eligible defaults. Narrowing read dates intersects an active creation range. Widening read dates never widens the creation range or restores an opt-out. ID selections exclude creation. The summary, receipt and Connected agents show actual dates and rights.

On private instances with Race analysis, Full coaching separately enables [past race matching](race-matching.md#agent-workspace) for all races in shared activity history. Its reviewed link proposals can include route imports. Removing activity history removes matching. Limiting matching or turning off proposals or imports shows **Customized**. Existing connections keep their original grants.

Athletes record dated reports in Settings and review them in Calendar. The most recent report sets the current state. Corrections can reorder the history. Equal dates keep entry order, including after a backdated report is corrected. The owner record keeps the original order when it differs from date order. This metadata stays out of assistant reads. Resolution requires a reported date. Each injury supports up to 200 progress updates, including resolution. At the limit an existing update can still be corrected. A proposal that reopens a resolved injury needs correction rights covering the original resolution date as well as permission for the command. The management window ends no later than today in the athlete’s time zone, with UTC as the fallback when there is no profile. A workout may carry optional feeling, discomfort and an injury reference or free area. Missing answers stay unknown. Linking a supported activity retains annotations.

New private Full coaching connections include reading and proposing [phase objectives](phase-objectives.md#agent-workspace) within planning dates, including after profile selection and reset. The summary, receipt and Connected agents reflect both choices. Deselect proposal access for read only. Deselecting objective access removes both grants. Historical sources, phase changes and scheduling remain separate. Existing grants, the demo, Analyse, Plan defaults and logging-only requests gain no access.

New private Full coaching approvals with phase objectives and training history also select [objective outcomes](training-outcomes.md). This includes reading objectives within shared history. Turning off outcomes leaves the planning permissions untouched. Reset or reselect Full coaching to restore the recommendation. Existing connections, narrower defaults, the demo and log-only requests gain no rights. Source access remains independent.

### On-demand weekly review

[Issue #540 and approved examples](https://github.com/bidulelabs/athlete-panel/issues/540) ask whether upcoming training still fits. Follow the [weekly guide](../../.agents/skills/athlete-panel-training-coaching/references/weekly-review.md) in the external assistant on request. Lead with the decision and strongest evidence. Show the dated recorded and planned work by sport, important sessions, exceptions, comparable changes, reported limits, upcoming commitments and a cue for reassessment. Link permitted evidence near each claim. Offer calculations on request. Never assume a blank day was rest or prescribe catch-up solely for a miss.

Use the [weekly protocol](agent-training.md#weekly-review-protocol), recent history and the [assessment workflow](#on-demand-performance-assessment) where applicable. Respect corrected reports, current constraints, phase focus, objectives and accepted decisions where available. Use a [phase objective](phase-objectives.md#agent-workspace) only when shared, active and relevant to the dates. State the intended change and review window. A target says nothing about whether it has been achieved. Distinguish facts, reports and interpretation. Ask only about a gap that changes the recommendation. Support training or activities alone, without benchmarks, health, coaching memory or a goal. There is no scheduled check-in, score, embedded chat or saved report.

If the plan fits, say so and stop. Even with planning rights, advice alone creates no draft. For an explicit adjustment request check existing proposals and refresh evidence before simulating only the affected sessions. Show the reason, changed totals and when to reassess. A request to simulate ends there. For a requested draft show the owner the exact changes in the existing review dialog. Keep medical and private detail out of saved decisions. The owner applies or rejects the whole proposal.

Verify the [synthetic weekly scenarios](../plans/weekly-coaching-review.md) including a linked 50-minute effort against 60 planned, partial weeks, two requested edits and changed evidence.

### On-demand performance assessment

[Issue #536 and its approved examples](https://github.com/bidulelabs/athlete-panel/issues/536) ask what to maintain, what to prioritize and how to measure progress. Start with the question, sport, event demands, dates and recent work. Support a focused question or multisport preparation with any useful authorized subset. The response stays in the external conversation. There is no automatic score, background analysis, new app view or saved report.

Use the [assessment guide](../../.agents/skills/athlete-panel-training-coaching/references/performance-assessment.md). Compare like periods and eligible protocols. Keep partial weeks, missing coverage, exclusions and duplicates visible. Separate observations, reports and possible explanations. For each of up to three priorities give dated evidence with links where supported, any conflicting evidence, uncertainty and one measurable next step. Ask only for a material gap.

Reuse [authorized history](agent-training.md#historical-read-protocol), [reported limitations](reported-feedback.md), [performed sets](strength-history.md), [benchmarks](workout-benchmarks.md#agent-workspace), [activity intervals](activity-comparisons.md) and [race comparisons](race-comparisons.md) independently. Check the installed operations before relying on any optional source. Refresh changed evidence before answering. No permission is added. Only a separate request can start a supported, scoped proposal. Show exactly what would change and how to reassess. The owner reviews the evidence and applies or rejects the proposal under the [existing safeguards](agent-training.md#proposal-review-presentation).

### Reported limitations

[Optional workout and race feedback](reported-feedback.md) adds athlete-reported factors and a short private note. New private Full coaching approvals with Race analysis include reading and proposing feedback for races in the selected history period. Switching back or resetting restores these defaults. Earlier grants and narrower presets keep their scope. Workout follow-up, private notes and race permissions are independent.

### Coaching preferences and recorded strength

[Comparable strength history](strength-history.md) uses the existing training and performed-exercise approvals. The owner can turn off reported strength corrections separately from workout logging. Full coaching and Plan retain their existing defaults, Analyse remains read only and older grants keep their explicit choices.

Switching Settings tabs preserves unsaved selections. Proposal review labels changes confined to one section as **Coaching preferences**, **Equipment and training locations** or **Nutrition settings**. Mixed and unrelated edits use **Profile**.

If the profile changes during an edit, **Reload saved data** refreshes the workspace and preserves the draft. **Load saved preferences** explicitly replaces it with the current values and revision. The athlete can then edit and save again.

Settings → Coaching applies across sports. Ambition starts at Ask me when needed and variety at balanced, retaining benchmarks while varying accessories. The current request takes precedence for one program. Saving a lasting preference requires explicit intent and owner approval of a revision-checked `coachingPreferences.update`. Only Full coaching shares and proposes preference changes by default.

All new profiles share actual strength results when training history is enabled. Historical `performedExercises` is an independently authorized, paginated section keyed by workout and performed date. It preserves saved IDs, names, equipment, per-side flags, zero weight and unknown repetitions. Sets without a logged load show a null weight. A completion with no recorded sets or loads returns no performed exercises. Older connections missing these permissions appear as **Customized**. Scheduled exercise details remain prescriptions. A missing scope flag grants nothing.

### Training equipment

The owner approved location-specific inventories for strength and street workouts on 16 December 2026. **Settings → Coaching** saves equipment independently of ambition and variety. Built-in IDs and custom UUIDs identify equipment. A single optional default selects a location. Its local preferences override the general preferred, neutral or avoid choice. Liking equipment does not imply access. A partial list leaves absent items unknown. A complete list excludes unlisted items. Bodyweight only rules out equipment including pull-up bars.

Quantities are optional. Fixed loads have quantities per weight. Adjustable loads have per-item bounds and an optional increment. Values are stored in kilograms and shown in profile units. Only an unsaved location can be discarded. Archiving retains the saved ID and falls back to the saved name if the draft name is blank. Saving a normalized, unchanged name keeps the server revision. Duplicating it creates an independent inventory. A stale revision must be reloaded before saving. Existing grants and historical profile exports exclude the new settings.

New Full coaching approvals share locations and inventories and allow proposed changes. Separate read and propose controls are available under **Coaching preferences and memory**. An unambiguous change such as buying a pair of dumbbells for the home gym can trigger a proposal. A week away from home changes only its sessions. An actual load is never a lasting preference. Use the athlete's current instructions, actual availability and performance before local and general preferences. Keep useful benchmarks while varying accessories.

[Inventory tests](../../tests/unit/equipment.test.ts) cover valid and invalid loads, preference precedence and archive integrity. [Browser cases](../../tests/e2e/equipment.spec.ts) cover draft retention, duplication and persistence. [Database tests](../../tests/integration/coaching.test.ts) verify isolation and undo. See the [equipment execution record](../plans/equipment.md).

### Decision memory

A programming proposal can carry a short `coachingDecision` with objective, decision, rationale and optional reassessment and next progression. The author must omit sensitive information. Saving a decision requires explicit permission and at least one programming command. The contract rejects extra fields and checks that every supplied string contains 1 to 400 characters after trimming. It cannot detect all private content in free text. The athlete reviews the summary before application. There is no separate assistant write operation.

Only applied decisions join Coaching history in Settings. Owners can open the original proposal and change visibility. An authorized assistant receives at most ten decisions ordered by application time and proposal ID, after excluding hidden and undone records. Rejected, expired, pending and superseded proposals are ineligible. Context reads never recover prior conversations. Current reports, permissions and actual performance take precedence over a past intention. When the shared history changes after review, the athlete must review the new context before applying. Undone decisions remain in the owner's history. Their visibility can no longer be changed. The public demo allows history reads and denies visibility changes. A decision that fails its integrity check is rejected on proposal inspection, application and history reads.

Eligible new private Full coaching approvals include [benchmark definitions, results, protocol proposals, attempt proposals and repeat scheduling](workout-benchmarks.md#agent-workspace), including on profile selection and reset. Keep narrower profiles and existing grants unchanged.

For [fueling](fueling-rehearsals.md), eligible new private Full coaching approvals include read-only historical race intake (`history.raceHistory.raceIntake.read`). Keep the selected races, dates, plugin availability, profile reset, opt-outs and confirmation rules. Race results alone do not share intake or symptoms. Rehearsals require their own selected planning races and `includeRehearsals`. Saved products always need independent permission and review.

For [effort conditions](effort-conditions.md), eligible new private Full coaching approvals include reading observations and proposing athlete reports separately. Preserve opt-outs and existing grants. Apply parent selections before reporting any counts. Subjective feedback and recorded comparisons each require their own permissions.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| Faster second half and slower matched climb | Cite both efforts, extra descent and timing basis. Leave the cause open | [Runner](../../tests/e2e/race-comparisons.spec.ts) and [conversation scenarios](../plans/performance-assessment.md) |
| Strength only, partial week, then a requested edit | Cite performed sets. No write on assessment. Recheck a correction and show one changed session | [Strength](../../tests/integration/strength-history.test.ts) |
| Faster 2 km with fewer stops | Distinguish moving and stopped time. Keep unavailable or contextual improvement unknown. Recheck a requested step change | [Intervals](../../tests/integration/activity-comparison.test.ts) and [recorded attempts](../../tests/e2e/activity-comparisons.spec.ts) |
| Repeated power test | Compare eligible attempts on one protocol. Recheck source revisions and exclude missing clocks or power | [Benchmark assessment](../../tests/integration/benchmarks.test.ts) |
| Mixed sports, no race or sensors | Keep a linked effort distinct from its plan, flag possible duplicates and limit advice to measured work | [History](../../tests/integration/agent-history.test.ts) |
| Prior decisions unshared, hidden or revoked | Withhold them. A permitted read creates no planning baseline | [Memory](../../tests/integration/coaching.test.ts) |
| Different planned and performed days, missing reps, or legacy approval | Return only actuals on approved performance dates with unknowns intact | [Database](../../tests/integration/coaching.test.ts) |
| Save preferences and return in another session | Only authorized readers see them | [Browser](../../tests/e2e/completion-details.spec.ts) and database cases |
| Hidden, undone, pending or rejected decisions | Filter before the ten-entry limit. Reject changed decision content | [Database](../../tests/integration/coaching.test.ts) |
| Review and hide a decision | Preview, apply, hide, reopen original and verify the next assistant read | [Browser](../../tests/e2e/coaching-memory.spec.ts) |
| General pairing, profile switch, customized access or a specific log | No required checkbox, no implicit expansion, summary matches the submitted scope | [Browser](../../tests/e2e/agent-connect.spec.ts), [profiles](../../tests/unit/coaching-access.test.ts) |
| New or reset Full coaching connection | Summary and saved grant include private notes, library search and downloads and management proposals on private instances. Earlier grants retain their scope. | [Approval](../../tests/e2e/agent-connect.spec.ts), [profiles](../../tests/unit/coaching-access.test.ts) |
| All prerequisites available | Every permission in the preset and every boolean permission in the new grant is enabled. Selected file management can be turned off without withdrawing the files. | [Permission coverage](../../tests/unit/coaching-access.test.ts), [selection and reset](../../tests/e2e/agent-connect.spec.ts) |
| More than five races or a race opt-out | The first five are checked. The owner can replace or clear them. Advanced permissions require a race. | [Race approvals](../../tests/e2e/agent-race-plans.spec.ts) |
| Out-of-period correction or missing deletion confirmation | Refuse the action. Compatible undo restores a confirmed deletion | [Database](../../tests/integration/coaching.test.ts) |
| Update and log discomfort | Settings and workout details display the report in both themes | [Browser](../../tests/e2e/completion-details.spec.ts) |
| Leave a progress draft or review conflicting workout feedback | Cancelling navigation preserves the draft. The review shows both sets of answers and keeps the selected version | [Browser](../../tests/e2e/completion-details.spec.ts) |
| Another editor records feedback while a skip is pending | Compare the saved answers and the proposed removal. Saving stays disabled until the chosen status and feedback agree | [Browser](../../tests/e2e/edit-review.spec.ts) |
| The grant omits the final injury report | The proposal snapshot accepts a partial timeline. Review and application preserve the full record and its resolution date | [Database](../../tests/integration/coaching.test.ts) |

## Observed implementation

The [canonical entry point](../../.agents/skills/athlete-panel-training-coaching/SKILL.md) routes progress questions to the same reference in the checkout, generated adapters and [standalone setup](../../scripts/build-agent.ts). The [decision read](agent-training.md#read-only-coaching-history) uses the planning projection without starting a proposal. See the [repeatable assessment scenarios](../plans/performance-assessment.md) and [upgrade steps](../development.md#performance-assessment-upgrade).

The [approval form](../../plugins/agent-bridge/connection-access.tsx) expands the [profile](../../packages/contracts/src/coaching-access.ts) to explicit version 2 fields. Earlier Full coaching grants missing the new defaults can appear as **Customized**. [Verification record](../plans/full-coaching-defaults.md). Missing fields are disabled. The receipt and connected list derive labels from those fields. The bridge checks permissions on submission and replay. Existing audit and optimistic concurrency apply to all mutations.

## Contracts and constraints

Full coaching keeps the previous calendar year through the approval day for injury management when all history is shared. With a dated history it follows those dates through today. A separate injury interval can cover up to five years and must end no later than today. With neither interval, writes are off. The bridge checks the original and new progress dates and the entire record for deletion. Each deletion requires the injury ID in the owner's apply request. It preserves the reported area and the dormant link on the completion, so undo restores associations. The agent can propose creation, dated updates, corrections, resolution and explicit whole-record deletion. Original-record edits remain owner-only.

Follow-up reads need explicit permission. Future planning may include the latest dated state of an open injury. Creating an injury with private notes requires the planning notes grant. Private comments require the corresponding notes grant. Historical workout feedback uses performed dates. No automatic diagnosis, recovery or direct assistant writes.

## Verification and release details

During the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation), run `pnpm db:migrate` to refresh the installed composition for Athlete, Training, Calendar and Agent Bridge before restarting web and worker. This refresh records Athlete 1.12.0, Training 2.31.0, Calendar 2.8.0 and Agent Bridge 2.26.0. The same command applies [migration 006](../../plugins/agent-bridge/migrations/006-coaching-decisions.sql) to create the coaching decision table. Preferences, recorded strength results, access profiles, injury progress and feedback need no separate SQL migration or athlete record rewrite. See the [execution record](../plans/coaching-continuity.md).
