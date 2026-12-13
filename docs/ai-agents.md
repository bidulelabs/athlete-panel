# AI agents

Athlete Panel separates **training assistance** from **application development**. Both use an external agent of your choice; the application has no embedded chat, model SDK or required AI subscription.

## Propose training changes

From a local checkout with dependencies installed:

```sh
pnpm agent connect --url http://127.0.0.1:3000
```

Ask your AI agent to run the command in your conversation, or run it in your terminal. It opens the approval page. Sign in and enter the code from the same conversation or terminal. For a remote instance, supply its HTTPS address. Use `--no-open` to print the approval link.

The approval form starts with the past year of history and the next 12 weeks for proposals. You choose which history dates and categories the agent may read. You can grant history alone for analysis. If you also allow suggestions, choose a separate planning period: the agent can read training context for those dates and submit proposed changes. Private notes are off by default and have separate controls for history and planning. Access defaults to one week. Choose an expiry of up to one month (30 days), then approve.

After approval, the permission receipt shows what you shared and when access expires. When the command saves your credential, it prints **Connected.** in the AI conversation or terminal where you started. If the command timed out, run it again there. While access is active, you can reopen the receipt from the original approval link.

For example, you can share the past four weeks and allow suggestions for the next two. The agent can review those weeks and suggest moving Tuesday’s run to Thursday. The calendar changes only when you review and apply the proposal in **Agent workspace**.

Then ask your agent:

> Read the training-planning skill linked in AGENTS.md. Review my recent training and availability, and propose adjustments to next week's pending workouts. Explain the changes for my review.

The training skill loads the [coaching workflow](../.agents/skills/athlete-panel-training-coaching/SKILL.md) for program creation and workout adjustments. The agent reads your context first, asks brief questions only when missing answers would materially change the plan, and proceeds directly when it has enough information. For a request such as “Generate a three-month trail-running program,” it clarifies unresolved goals, dates, availability, terrain and constraints, then prepares the requested program. Essential questions wait for your answer; minor assumptions are stated. This conversation happens in your agent, without requiring a special planning mode. Your answers do not apply calendar changes.

With history access, the agent can read the approved period:

```sh
pnpm agent history summary --period week --out private-exports/history.json
```

With planning access, it can read the planning context, run a read-only server preflight check, and submit a proposal it has prepared:

```sh
pnpm agent context --out private-exports/context.json
pnpm agent propose --check --file private-exports/proposal.json
pnpm agent propose --file private-exports/proposal.json
```

`pnpm agent propose --check` sends the proposal envelope to `POST /api/agent/propose-check` and runs the same bounded context, scope, note-permission and batch validation checks as submission without creating a pending proposal. It also verifies any cycling workouts the file marks as required for Zwift export ([Zwift workout proposals](features/agent-training.md#zwift-workout-proposals)).

The agent prepares the proposal file using the [training skill](../.agents/skills/athlete-panel-training-planning/SKILL.md) and shared schemas. You review the exact diff in **Agent workspace** and apply it yourself. Validation, scope and freshness checks run again at application time; a stale or invalid batch writes nothing.

New planning connections also allow proposals to create races and dated goals by default. Uncheck **Allow proposals to create races and goals** during approval to disable this. Existing connections keep their original permissions; reconnect to enable event creation. Events use the same proposal dates and notes permission, and can be reviewed/applied together with a training plan. Agents cannot edit or delete existing events. Obvious duplicates are blocked, including when an event is added while a proposal is awaiting review.

They also allow proposals to change [plan phases](features/plan-phases.md) by default: phases with a focus and optional weekly hours, distance and climbing targets, within the proposal dates. Uncheck **Allow proposals to change plan phases** during approval to disable this; existing connections need to reconnect.

When **Cycling ZWO export** is enabled in **Plugins**, the planning context advertises `capabilities.zwiftWorkouts`, and proposals can list created or updated cycling workouts under `requirements.zwiftWorkoutIds`. Running `pnpm agent propose --check` validates Zwift compatibility (timed steps, fixed watts, watt bands, `% FTP` and directional ramps) before submission, and owner review labels verified workouts **Ready for Zwift**. Those same structured cycling prescriptions also run directly in **Smart trainer control** (`personal-plugins/trainer-control`) over Web Bluetooth FTMS once enabled in **Plugins**. [Zwift workout proposals](features/agent-training.md#zwift-workout-proposals) · [Cycling ZWO export](features/cycling-zwo-export.md) · [Smart trainer control](features/trainer-control.md)

Tell your agent how a workout went, including any weights, sets and reps. For example, “I did 35 minutes, effort 7/10, and three sets of split squats for 8, 8 and 6 reps per side with two 6 kg kettlebells.” If you need a new connection, the agent can request the workout’s performed date. Choosing **Yes, for me to review** includes workout logging for the approved dates. Review the proposed log before saving it. Garmin and Apple Health supply the measurements for linked sessions. [Workout log proposals](features/agent-training.md#workout-log-proposals)

The CLI saves its credential in `~/.config/athlete-panel/agent.json` with owner-only file permissions. It is **not encrypted on disk**. Grants expire, and you can revoke them in the app. The agent may read or propose only within the access you approved. Context and proposal files can contain personal data; keep them private and out of version control.

Give the proposal a short `title` (up to 100 characters). When explicitly revising an active proposal from this connection, include its returned ID in `replaces` (an array of up to 20 direct predecessors). Keep the IDs for follow-up revisions. Omit `replaces` for independent suggestions, even for identical dates. Applying a revision archives its still-active predecessors, including earlier links in the chain.

## Prepare a race with an assistant

Open **Races**, choose the race, and select **Open Agent workspace** on **Preparation**. **Connect your agent** opens at once, and, when the race is one the approval offers, the second step names it. With suggestions allowed and Race analysis on, the approval offers **Race to prepare**: **None**, or a race from today to one year ahead. Choosing a race sets the proposal dates from today to race day; you can still edit them.

What the choices allow:

- **Race to prepare** scopes race plan access and proposals to that race. The assistant reads its race plan, its fueling rehearsals, your nutrition settings (products, carry capacity, preferences and the hourly amounts you take and aim for) and a summary of its course. It can propose the race plan: briefing, pacing by section, start time, finish cutoff, aid stations, nutrition, assumptions and open questions, while race day is within the proposal dates. It never sets your target and cannot write fueling rehearsals. The dates, categories and permissions you approve for planning and history still apply as for any connection: the assistant can read the training, events, injuries and other data they cover, and can propose ordinary training changes, whatever race you choose. [Race plan proposals](features/agent-training.md#race-plan-proposals)
- **Lessons from past race reviews** is unchecked by default. Checked, the assistant also reads the lessons you wrote in **Review** for up to ten of your most recent other races that have lessons, with each race's title and date.
- **Allow proposals to add or change nutrition settings** is unchecked by default. Checked, the assistant can propose products, carry capacity, preferences and hourly amounts in your nutrition settings. It cannot remove a product. [Nutrition proposals](features/agent-training.md#nutrition-proposals)

The assistant never sees the course coordinates, file names or titles of past efforts, and it never reads anything else from a race review. The race plan and nutrition changes appear in **Agent workspace** like any proposal: nothing is written until you apply it, and you can undo it. A connection approved before these choices existed keeps what it had; connect again to add them.

Give each race a priority (**A**, **B** or **C**) in **Add event**. The assistant reads it, and can set it on a race it proposes to create. It plans taper and recovery around each race by priority, as phases when **Allow proposals to change plan phases** is checked, and asks you for the priority of a race that has none. [Taper and recovery by race priority](features/agent-training.md#taper-and-recovery-by-race-priority) · [Race priority](features/race-preparation.md#race-priority)

## Build a personal extension

Ask a coding agent to read the [plugin-development skill](../.agents/skills/athlete-panel-plugin-development/SKILL.md), then describe the feature you want. For example:

> Add a printable training week with planned sessions, intervals and strength exercises. Use public contracts, make notes optional, and preview it with synthetic data.

The [printable training week example](../personal-plugins/printable-training-week) demonstrates this architecture. It ships off by default. Turn it on in **Plugins** to print immediately. The [activation and preview guide](development.md#printable-training-week-example) covers upgrades and custom builds. New code requires review, composition validation, a build and restart. Installed features continue working after the agent exits.

## Supported interfaces

| Interface         | Current support                                                                        |
| ----------------- | -------------------------------------------------------------------------------------- |
| CLI               | Browser approval, scoped history reads, planning context, read-only proposal preflight (`--check`) and proposal submission |
| HTTP API          | Pairing uses `POST /api/agent/connect` (public CLI enrollment), `GET /api/agent/connect` (poll) and `POST /api/agent/connect-cancel` (cancel). History grants allow `POST /api/agent/history-{discover,summary,records,context}`. Planning grants allow `GET /api/agent/context`, `POST /api/agent/propose-check` and `POST /api/agent/propose`. |
| Repository skills | Canonical `.agents/skills/` instructions and generated `.claude/skills/` adapters      |
| MCP               | Not implemented                                                                        |

Skill files can be read by other harnesses; automatic discovery depends on the installed harness and has separate verification gates. This is a documented CLI/HTTP workflow, not a claim of universal agent compatibility. See [agent training](features/agent-training.md) and the [CLI reference](development.md#external-agent-cli).
