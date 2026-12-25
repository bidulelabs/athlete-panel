# Race overview

## Purpose and scope

Show what the athlete can do next for one race. The owner and an authorized assistant use the same date, outcome and comparison rules. This page does not track the runner live or fetch data from a provider.

## Intended behavior

Requested in [issue #452](https://github.com/bidulelabs/athlete-panel/issues/452). This implementation is for review. The athlete's profile timezone determines the calendar day. Opening a race does not change it.

| State | What comes first |
| --- | --- |
| Upcoming | Countdown, target, opening effort and a preparation action. Trail races can show a course profile, finish range including stops, stations and packing progress. Road races need no course. |
| Race day | Start, opening effort, first on-course station when available, race card when prepared, and **Record result**. A recording alone does not establish an outcome. |
| Past with no outcome | **Record result** and **Find activity** or the linked recording. An overnight event stays unconfirmed until the owner records an outcome. |
| Reviewed | Outcome and available official time, including on race day. Identify owner elapsed time, watch duration or manual time when used instead. A DNF retains partial facts. DNS omits finish and recording metrics. |

Open **Races**, select a race, or use **Open race** in Season planner or the title in Race history. Existing direct addresses for [specific tabs](race-preparation.md#race-type) keep working. A bare race ID keeps the Calendar shortcut to Course or road Preparation. The overview keeps the Calendar date and applicable plan week available. If only a saved watch snapshot remains, the overview keeps its measurements and offers **Find activity**. Past trail details sit under **Course and preparation**. The saved plan belongs to Review.

**Opening effort** only shows guidance from a current pacing section beginning at zero metres. A plan for a later section still counts as saved pacing. After a DNF, **Partial distance** can come from the athlete. **Recorded distance** requires a distance on the recording itself.

When published evidence is shared, `result.published` adds [standings, edition details and sources](race-results.md#published-results). Review carries the full owner history. Overview omits the selected lookup, watch payload and proposal digest. Use Race history for a fresh proposal baseline. A watch difference is signed in seconds and recorded pace still uses recorded duration and distance.

Check a stale plan in Preparation. If the race and saved review dates disagree, check the review before editing. A finish comparison uses elapsed seconds including planned stops from the [frozen plan](race-results.md). A positive difference means a longer finish. After-start and uncertain snapshots have separate labels. A watch duration can differ from official time and cannot supply an elapsed forecast comparison. Open [Analysis](race-recording-data.md#analysis-tab) to see recorded charts and compare intervals.

### Proposal status

**Awaiting approval** marks an owner decision. **Review proposal** opens the exact immutable proposal with every affected race. An official time or link still counts as missing until applied. Recording, result, lesson and plan drafts can coexist. Each review stays reachable. Use **Back to race history** to return to the same filtered list and control or the race button to return to Overview. If a race disappears, the list falls back to its heading. If Race analysis is disabled the workspace can still display the decision without a race return link. Reload a review to see a decision made in another tab.

A new private Full coaching connection preselects `raceProposalStatus` when an eligible race action is selected. An owner may turn it off independently. The [status read](../ai-agents.md#track-race-proposals) reports only that connection’s currently shared proposals. A withheld read never means there are no proposals. Rejection, expiry, supersession, undo and stale evidence have different recovery steps. A stale draft remains pending until decided or expired.

## Acceptance scenarios

| Case | Expected | Evidence |
| --- | --- | --- |
| Cross midnight twice in Paris with a road race open | The action changes without a write. A failed read can be retried. Declining a race switch retains the target draft. | [Browser checks](../../tests/e2e/race-overview.spec.ts) |
| Save a finish, DNF or DNS on race day | Show the outcome immediately on Overview and keep Review reachable. | [Race-day cases](../../tests/e2e/race-overview.spec.ts) |
| Only a watch duration, or an estimate saved too late | Omit a forecast difference. Keep an authorized watch discrepancy distinct. | [Source checks](../../tests/unit/race-history.test.ts) |
| Race outside the grant, unavailable plugin, revoked grant or restricted measurements | Deny the read or omit the unshared section and its missing-data prompts. | [Planning grants](../../tests/integration/agent-race-plans.test.ts), [history grants](../../tests/integration/race-history.test.ts) |
| Only the final climb has pacing | Show saved pacing and leave the opening effort empty. | [Shared plan checks](../../tests/integration/agent-race-plans.test.ts) |
| The athlete reports a partial distance and the manual recording has none | Count the reported distance once in history. Leave recorded distance and pace unknown. | [Result and recording checks](../../tests/integration/race-history.test.ts) |
| The same requests arrive concurrently | One draft survives, changing the key alone cannot create a copy and a revision only supersedes earlier proposals on Apply | [Result and API tests](../../tests/integration/race-history.test.ts) |
| Sixty unrelated decisions follow a pending item | The scoped query still returns it. A hidden race or guessed ID reveals no count, action or link | [Result and API tests](../../tests/integration/race-history.test.ts) |
| A link proposal covers two races and the first also has an unapproved result | Keep both actions visible. Hide the whole link in a narrowed grant and preserve the owner's full review | [Recording tests](../../tests/integration/race-matching.test.ts) |
| A proposed creation has no saved event yet | Show only its draft reference until applied. Undo removes the permanent ID from the status projection | [Past race tests](../../tests/integration/past-races.test.ts) |
| A proposal awaits a decision | Open the exact proposal, reject or confirm and apply, then return to the same race. Hide the return link when Race analysis is disabled. Only successful application changes the result. | [Standalone agent and owner](../../tests/e2e/race-history.spec.ts) |

## Observed implementation

[Race analysis](../../plugins/race-analysis/overview-model.ts) derives a view from the selected race, saved preparation and permitted [history](race-history.md). [Agent Bridge](../../plugins/agent-bridge/workspace-lists.ts) filters the owner's session-visible proposal list by the event on the evaluated plan, link or review change before pagination. A proposal can include more than one change. Review the entire diff. Rejection, expiry, stale-data checks, audit and undo retain the [proposal rules](agent-training.md).

## Contracts and constraints

`POST /api/agent/race-overview` takes `{"raceId":"<uuid>"}` and returns the [overview contract](../../packages/contracts/src/race-overview.ts). The response contains one state, permitted sections, owner paths and available proposal families. Omitted sections are unknown. `preparation.pacingWritten` reports whether any pacing is saved, even when `openingEffort` is null. A generic past state without a result section says nothing about a finish. If scenario access is off, the course estimate excludes the private effort and weather adjustments. Read the [agent guide](../ai-agents.md#read-a-race-overview) for proposal prerequisites.

When authorized, Overview, History and matching rows add pending `proposalStatus` hints independently of permissions and totals. [Agent Bridge](../../plugins/agent-bridge/race-proposals.ts) validates every target before projecting a hint. It indexes candidate actions and races separately from the owner inbox. Matching hints never enter the evidence digest. Role changes, expired credentials, withdrawn permissions and unavailable races cannot be used to recover a hidden link. Agent Bridge migration 008 builds indexes that lock proposal writes while they build. Schedule a maintenance window, back up the database and run `pnpm db:migrate` for the migration and composition refresh. See the [public contract](../../packages/contracts/src/race-proposals.ts), [design decision](../decisions/068-race-proposal-status.md) and [upgrade procedure](../development.md#race-proposal-status-upgrade).
