# Feature: Plan phases

## Purpose and scope

The athlete splits the coming months into phases (base, build, peak, taper, recovery), each with what it trains and, if wanted, a weekly volume target. A fully written plan works with phases alone; a plan detailed two weeks at a time uses the targets as the volume estimate for the weeks not written yet.

Outside scope: generating or prefilling workouts from phases, automatic load or ramp-rate advice, and anything that changes existing workouts.

## Intended behavior

Specification status: approved. Covers stored phases, editing them inside a plan, weeks edited by hand, the Charts target band, the Calendar week header and agent proposals.

Requirement source: [issue #97](https://github.com/bidulelabs/athlete-panel/issues/97), the owner's answers on it (ski touring counts fully in hours; phases stand on calendar dates, across plans) and the 2026-11-10 review summary (phases inside the plan view, optional targets, a focus per phase), the owner's reply of 2026-11-10 on editable weekly targets (a fifth change on top of the agent proposals) and the 2026-11-12 follow-up (targets beside their workout weeks, an explicit choice when moving or duplicating a plan).

- A phase is stored on calendar dates, owned by Training and attached to no plan, so one season can span several plans and nothing is copied or counted twice.
- A phase has a name, a role (base, build, peak, taper or recovery), a first day, a last day and an optional focus of up to 120 characters, such as "VO2max" or "Taper for Grenoble-Vizille". Phases cannot overlap; a phase may start the day after the previous one ends. A refusal names both phases and their dates, such as `Phases cannot overlap. "Base" runs 2026-11-02 to 2026-12-27 and "Build" runs 2026-12-01 to 2027-01-10.` A proposal check or submission from a connected assistant gets only `Phases cannot overlap.`, because the other phase may lie outside the dates the assistant may read.
- Weekly hours, distance and climbing targets are each optional; a phase can have none. A target is a range (at least, at most) for the first week and for the last week; the weeks between move in a straight line from one to the other.
- A week belongs to the phase that holds its first day, so targets follow the athlete's week start.
- A week inside a phase can be set by hand: a minimum and maximum for hours, distance or climbing, each on its own. Only edited weeks are stored, keyed by the Monday of the week; the other weeks and the targets an edited week leaves out stay calculated. After a change of week start, an edited week applies to the week holding its Monday and keeps its edits when saved. A phase with no target lists its weeks too, so a first week can be set by hand.
- Each calendar week of a phase shows its target with the plan's weeks, keyed by the Monday of the calendar week. When a plan week starts the same day as the calendar week, the target sits in that week's header beside its planned total; a week of the phase with no workout still shows its header and target. When the plan starts on another day than the week start, its weeks never carry a target: each calendar week of the phase shows as its own **Calendar week** row, with its own dates, between the plan weeks. A plan shows the calendar weeks that overlap it, until the next scheduled plan starts. Each target offers **Edit target**, marks an edited week and offers **Reset to calculated**. Changing the first or last week keeps edited weeks. Moving the phase dates drops edited weeks left outside, and the editor names them before saving. Workouts are never changed.
- **Moving a plan** (a new start date in **Edit plan**) keeps phases on their dates unless the owner picks **Move … with the plan**, which moves the plan's own phases and their edited weeks by the same number of days. An edited week goes to the calendar week holding its moved Monday; one that falls outside the moved phase is named before saving and dropped. A phase another scheduled plan also shows is never moved: the editor names it and the plan it is shared with. Unscheduling a plan says the phases stay on their dates. **Duplicate** says the phases stay on their dates and are not copied; the unscheduled copy shows the phases on its own dates once scheduled.
- Hours count every sport, ski touring included.
- **Training timeline** aligns weekly volume, phases and races to the same plan weeks. Clip phase bands to the visible weeks and the next plan boundary. A week starting on or after the next plan’s first day keeps its written workouts in the earlier plan without a phase or target. A shared phase retains its original dates for calculating targets. Include a race immediately after the final phase when it precedes the next plan. Show the selected week separately from the week containing today. Undated workouts have weekly volume without dates, phases or race marks.
- Select a phase band or open **Phases & targets** for editing and comparison. Selecting a plan week in the comparison opens its workouts. The timeline’s date range opens the full list of dates and phases, with **Wider season** available for surrounding context. A race mark opens the race when available. Plan details retains the existing editors. The [Season block](race-preparation.md#season-block) uses the same dates. A phase can be opened with `/plans?focus=<planId>&tab=phases&phase=<phaseId>`.
- A scheduled plan shows one block for each phase that overlaps it: from the plan's first day to the day before the next scheduled plan starts, or every later phase when no plan starts later. The block's header shows the name, role, dates, focus and targets, with **Edit** and **Delete**; the written weeks whose first day falls in the phase sit inside the block, on a shared border and background. Weeks outside every phase stay outside any block, and a phase past the last written week shows as a block without weeks. An unscheduled plan shows no phase.
- **Add phase** in a scheduled plan opens the editor with the first day after the last phase shown, or the plan's first day. Every target is off until the owner ticks it; unticking removes the target. Targets are entered in hours, in kilometres or miles, and in metres or feet following the profile units.
- Deleting a phase leaves workouts as they are. Deleting a plan leaves its phases on their dates, since phases belong to the calendar; a phase dated before every remaining plan shows in no plan, so the overlap message above is how the owner finds it, and the **Plan phases** period in Charts includes it.
- **Charts** draws the hours and climbing targets behind the bars of Volume and climbing, into future weeks, only for weeks with that target, edited weeks included, and names each phase under the weeks; **Plan phases** in Period shows every phase. Details in [Charts](charts.md).
- **Calendar:** a week inside a phase with an hours target shows Target, Planned and Recorded hours side by side; Planned always comes from workouts, and with no workouts the target takes the place of **No plan**. Details in [Training workspace](training-workspace.md).
- Agents read the phases that touch their planning dates as context, focus included. With the **Allow proposals to change plan phases** permission, they propose phase changes within their proposal dates through the usual owner review, in the same proposal as the workouts. Details in [Agent training](agent-training.md#plan-phase-proposals).

[Phase objectives](phase-objectives.md) add an optional outcome inside **Phases & targets**. A move must still cover the active objective dates. Revise or retire the objective before removing its phase or moving it outside those dates.

## Acceptance scenarios

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| Select a scheduled plan with phases or races and an unscheduled plan | Training timeline identifies selected dates, distinguishes the current week and omits dated controls for an undated plan | `tests/unit/season-timeline.test.ts`, `tests/e2e/plan-phases.spec.ts` |
| Owner adds a phase with hours only, or with no focus and no target | Stored with an empty focus and no other target; the header lists only the targets set | `tests/unit/plan-phases.test.ts`, `tests/e2e/plan-phases.spec.ts` |
| Focus with spaces around it, or over 120 characters | Trimmed; refused over 120 | `tests/unit/plan-phases.test.ts` |
| Phase starting on the last day of another | Refused: phases cannot overlap; the next day is accepted | `tests/unit/plan-phases.test.ts` |
| Overlapping phase added after the plan that showed the other phase was deleted | Refused with both phase names and dates; the first phase is still stored | `tests/unit/plan-phases.test.ts`, `tests/integration/plan-phases.test.ts` |
| Last day before first day, or a maximum below its minimum | Refused; a one-day phase and equal bounds are accepted | `tests/unit/plan-phases.test.ts` |
| Plan followed by a later scheduled plan, last plan, unscheduled plan | Phases until the next plan starts; every later phase; none | `tests/unit/plan-phases.test.ts` |
| Weeks inside a phase, before or after it, a phase starting after a week's first day, a phase past the last written week | Inside its block; outside every block; the week stays outside; a block without weeks | `tests/unit/plan-phases.test.ts`, `tests/e2e/plan-phases.spec.ts` |
| Owner saves a phase without touching a target, such as 8.25 h | The stored target is kept as it was, not rounded through the form | `tests/unit/phase-editor.test.ts`, `tests/e2e/plan-phases.spec.ts` |
| Owner unticks distance while editing | Distance target removed | `tests/e2e/plan-phases.spec.ts` |
| Agent proposal still pending from before this change | Its saved context still matches its digest; it reviews as ready and applies | `tests/integration/proposal-review.test.ts` |
| Agent sends `period.create` without the phase permission | Refused, nothing stored | `tests/integration/agent-periods.test.ts` |
| Plan starting on the week start, plan starting midweek, next scheduled plan | Target in the plan week header, empty weeks included; **Calendar week** rows apart from plan weeks, none in a plan week header; calendar weeks stop at the next plan | `tests/unit/plan-phases.test.ts`, `tests/e2e/plan-phases.spec.ts` |
| Owner moves a plan with an own phase and a phase shared with the next plan | Keep is the default; **Move** moves the own phase and its edited weeks; the shared phase is named and stays | `tests/unit/plan-phases.test.ts`, `tests/e2e/plan-phases.spec.ts` |
| Move by a number of days that leaves an edited week outside the moved phase | That week is named and dropped; the others follow | `tests/unit/plan-phases.test.ts` |
| Owner duplicates a plan with phases | The confirmation says the phases stay on their dates and are not copied | `tests/e2e/plan-phases.spec.ts` |
| Week 3 of a four-week Build lowered to 6–8 h | Weeks 1, 2 and 4 stay calculated; Plan view, Calendar and Charts show 6–8 h for week 3; **Reset to calculated** brings back 10–12 h | `tests/unit/edited-weeks.test.ts`, `tests/e2e/edited-weeks.spec.ts` |
| First and last week targets change; phase dates move | Edited weeks kept; edited weeks left outside dropped, named in the editor before saving | `tests/unit/edited-weeks.test.ts`, `tests/e2e/edited-weeks.spec.ts` |
| Edited week outside the phase, not keyed by a Monday, with no target, or with a maximum below its minimum | Refused; the Monday after a phase ending on Sunday is accepted | `tests/unit/edited-weeks.test.ts` |
| Week start changed from Monday to Sunday, then a week saved unchanged, edited or reset | The other edited weeks stay; a new edit is keyed by its Monday | `tests/unit/edited-weeks.test.ts` |
| Phase proposal submitted before edited weeks, reviewed after | Ready to apply, same digest | `tests/integration/proposal-review.test.ts` |
| Agent edits one week with the phase permission, without it, or outside the phase | Applied; refused; refused | `tests/integration/agent-periods.test.ts` |
| Agent planning read | Only phases touching the grant dates are shared | `tests/unit/plan-phases.test.ts` |
| Workspace read for any date range | Every phase is returned, focus included | `tests/integration/plan-phases.test.ts` |
| Week inside a phase, first week of a phase not aligned with the week start, one-week phase | Target interpolated by week; the week takes the phase holding its first day; first week target | `tests/unit/phase-targets.test.ts` |
| Calendar week with planned workouts, without workouts, outside every phase | `Target 8–9 h · Planned 9 h · Recorded 7 h`; `Target 10–11 h` in the header and band; **No plan** | `tests/unit/week-hours.test.ts`, `tests/e2e/weekly-summary.spec.ts` |
| Charts over a period holding the phase | Each week takes the target of the phase holding its first day; the phase is named under its weeks | `tests/unit/phase-targets.test.ts`, `tests/e2e/charts-volume.spec.ts` |

## Observed implementation

Phases are `period` records in `training.records`, handled by `period.create`, `period.update` and `period.delete` (`plugins/training/engine/handlers/period.ts`). The overlap check runs on every workspace validation (`plugins/training/engine/state.ts`). Which phases a plan shows, which weeks each one holds, where each calendar week's target goes and which phases move with a plan is `plugins/training/plan-phases.ts`; the phase block and editor are `plugins/training/phases.tsx`. The target of a week comes from `weekTargets` (`plugins/training/phase-targets.ts`), edited week first, used by the plan week header and **Calendar week** rows (`plugins/training/phase-weeks.tsx`), Charts, the Calendar week header and agent review.

Evidence: the tests listed above.
Limits: static inspection and automated tests only.

## Contracts and constraints

- Contract: `periodValuesSchema`, `periodSchema` and the period commands in [`packages/contracts/src/domain.ts`](../../packages/contracts/src/domain.ts); `periods` in the workspace state defaults to an empty list, so stored proposal contexts written before this change still read; review checks a saved context against its digest as it was stored.
- No SQL migration: the records table already stores any Training record kind.
- The Plans timeline is released in Training 2.37 with Race analysis 1.28, which draws the same component on Races. Upgrade the application through the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) or [local update](../development.md#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition; no new SQL migration. Until they are recorded, the web readiness check returns 503 and the worker does not start.

## Verification and release details

[Development and verification guide](../development.md)

Release with the matching web and worker build through the [coordinated upgrade procedure](../development.md#coordinated-upgrades-and-plugin-activation). An agent that read planning context before the upgrade reads it again before submitting.
