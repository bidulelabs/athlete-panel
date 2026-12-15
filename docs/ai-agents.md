# AI agents

Athlete Panel separates **training assistance** from **application development**. Both use an external agent of your choice; the application has no embedded chat, model SDK or required AI subscription.

## Connect an agent

1. Open **Agent workspace → Connect an agent**. Choose **Preview message** to see what you’ll send, then **Copy & continue**. If your browser blocks copying, select and copy the displayed message and choose **I’ve copied it**.
2. Paste the message into your AI chat, send it and choose **I’ve sent it** in Athlete Panel. Check the instance address and release before your agent runs the downloaded CLI. Use only a server you trust. Your agent needs a terminal with Node.js 22.13 or later and network access to the instance. A local address such as `127.0.0.1` works only on the same machine.
3. Open the link your agent gives you, sign in and enter the matching code. Review the dates, data and expiry, then approve or decline. Keep passwords and tokens out of the conversation.
4. Wait for **Connected.** in the original conversation. Your agent can now use the approved data and the training instructions supplied by your instance. You review every proposed change.

The message points directly to `/agent-setup/start.md` on your instance. The guide links to the matching CLI, planning and coaching skills, and command schemas. No repository checkout, Git, pnpm or package installation is needed for this flow.

### Connect manually

On the first step, select **Use a terminal**. Download the CLI in a private directory on the machine where your agent runs. In that directory, run the command from **Copy command** in a shell with `shasum`. It checks the SHA-256 and starts the CLI only if the file matches the release. A mismatch can indicate an old or damaged download. Refresh the page and download again. The checksum comes from the same server as the file, so use an instance you trust.

If you don’t have `shasum`, follow the setup guide to compare the checksum using `sha256sum` or PowerShell. Once it matches, use the connection command with your instance address. This example uses a local instance on port 3000.

```sh
node athlete-panel.mjs --url http://127.0.0.1:3000 connect
```

For remote access, use the HTTPS address of your instance. Add `--no-open` to print the link without opening a browser. Use the same `--url` for every subsequent command. Each origin has its own saved connection. To end access, use **Connected agents → Disconnect** or run the same command with `disconnect` in place of `connect`. After an upgrade, fetch the new download from the instance. Developers can still use the [checkout CLI](development.md#external-agent-cli).

## Try the public demo

Use **Enter Demo** and follow [the same steps](#connect-an-agent). The download stores demo access separately from your private connection.

Use made-up data only. Your agent can read records other visitors have edited. Only the browser session that approved the connection can see its drafts, apply or reject them, or disconnect the agent. Applied changes and their summaries become part of the shared workspace. The sample proposal is read-only.

Agent access lasts up to one hour and ends sooner if you sign out or the demo resets. All agents you approve in one session share 8 MiB for planning snapshots and proposals. History reads count toward demo request limits. The next reset clears your connections and proposals. [Demo behavior](features/public-demo.md#agent-connections)

## Propose training changes

On a private instance the form starts with the past year of history and the next 12 weeks for proposals. Choose the history dates and categories the agent may read. You can grant history alone for analysis. If you also allow suggestions, choose a separate planning period. Private notes are off by default and have separate controls for history and planning. Access defaults to one week and can last up to 30 days.

After approval, the permission receipt shows what you shared and when access expires. When the command saves your credential, it prints **Connected.** in the AI conversation or terminal where you started. If the command timed out, run it again there. While access is active, you can reopen the receipt from the original approval link.

For example, you can share the past four weeks and allow suggestions for the next two. The agent can review those weeks and suggest moving Tuesday’s run to Thursday. The calendar changes only when you review and apply the proposal in **Agent workspace**.

You can then ask your agent for a change.

> Use the training skill from my instance. Review my recent training and availability, and propose adjustments to next week's pending workouts. Explain the changes for my review.

The training skill loads the [coaching workflow](../.agents/skills/athlete-panel-training-coaching/SKILL.md) for program creation and workout adjustments. The agent reads your context first, asks brief questions only when missing answers would materially change the plan, and proceeds directly when it has enough information. For a request such as “Generate a three-month trail-running program,” it clarifies unresolved goals, dates, availability, terrain and constraints, then prepares the requested program. Essential questions wait for your answer; minor assumptions are stated. This conversation happens in your agent, without requiring a special planning mode. Your answers do not apply calendar changes.

With history access, the agent can read the approved period. These examples use a local instance. Substitute the address shown in your dialog.

```sh
node athlete-panel.mjs --url http://127.0.0.1:3000 history summary --period week --out private-exports/history.json
```

With planning access, it can retrieve context, check a proposal file and submit it for review.

```sh
node athlete-panel.mjs --url http://127.0.0.1:3000 context --out private-exports/context.json
node athlete-panel.mjs --url http://127.0.0.1:3000 propose --check --file private-exports/proposal.json
node athlete-panel.mjs --url http://127.0.0.1:3000 propose --file private-exports/proposal.json
```

`propose --check` sends the proposal envelope to `POST /api/agent/propose-check` and runs the same bounded context, scope, note-permission and batch validation checks as submission without creating a pending proposal. It also verifies any cycling workouts the file marks as required for Zwift export ([Zwift workout proposals](features/agent-training.md#zwift-workout-proposals)).

The agent prepares the proposal file using the [training skill](../.agents/skills/athlete-panel-training-planning/SKILL.md) and shared schemas. You review the exact diff in **Agent workspace** and apply it yourself. Validation, scope and freshness checks run again at application time; a stale or invalid batch writes nothing.

New planning connections also allow proposals to create races and dated goals by default. Uncheck **Allow proposals to create races and goals** during approval to disable this. Existing connections keep their original permissions; reconnect to enable event creation. Events use the same proposal dates and notes permission, and can be reviewed/applied together with a training plan. Agents cannot edit or delete existing events. Obvious duplicates are blocked, including when an event is added while a proposal is awaiting review.

They also allow proposals to change [plan phases](features/plan-phases.md) by default: phases with a focus and optional weekly hours, distance and climbing targets, within the proposal dates. Uncheck **Allow proposals to change plan phases** during approval to disable this; existing connections need to reconnect.

When **Cycling ZWO export** is enabled in **Plugins**, the planning context advertises `capabilities.zwiftWorkouts`, and proposals can list created or updated cycling workouts under `requirements.zwiftWorkoutIds`. Running `propose --check` validates Zwift compatibility (timed steps, fixed watts, watt bands, `% FTP` and directional ramps) before submission, and owner review labels verified workouts **Ready for Zwift**. Those same structured cycling prescriptions also run directly in **Smart trainer control** (`personal-plugins/trainer-control`) over Web Bluetooth FTMS once enabled in **Plugins**. [Zwift workout proposals](features/agent-training.md#zwift-workout-proposals) · [Cycling ZWO export](features/cycling-zwo-export.md) · [Smart trainer control](features/trainer-control.md)

Tell your agent how a workout went, including any weights, sets and reps. For example, “I did 35 minutes, effort 7/10, and three sets of split squats for 8, 8 and 6 reps per side with two 6 kg kettlebells.” If you need a new connection, the agent can request the workout’s performed date. Choosing **Yes, for me to review** includes workout logging for the approved dates. Review the proposed log before saving it. Garmin and Apple Health supply the measurements for linked sessions. [Workout log proposals](features/agent-training.md#workout-log-proposals)

The downloaded CLI saves one file per instance under `~/.config/athlete-panel/instances/` with owner-only file permissions. Credentials are **not encrypted on disk**. Grants expire, and you can revoke them in the app. The agent may read or propose only within the access you approved. Context and proposal files can contain personal data; keep them private and out of version control.

Give the proposal a short `title` (up to 100 characters). When explicitly revising an active proposal from this connection, include its returned ID in `replaces` (an array of up to 20 direct predecessors). Keep the IDs for follow-up revisions. Omit `replaces` for independent suggestions, even for identical dates. Applying a revision archives its still-active predecessors, including earlier links in the chain.

## Prepare a race with an assistant

Open **Races**, choose the race, and select **Open Agent workspace** on **Preparation**. The setup guide in **Connect your agent** names the race when it’s eligible. With suggestions allowed and Race analysis enabled, **Races to prepare** lets you check up to five races from today through one year ahead. The proposal dates default to today through the latest selected race. You can edit them.

- **Selected races** share each plan, fueling rehearsals, a course summary and your nutrition profile. For races within the proposal dates the assistant can suggest briefing, pacing, start and cutoff times, aid stations and nutrition. It cannot set your target or write rehearsals. Your other approved dates and permissions still govern ordinary training proposals and history. [Race plan proposals](features/agent-training.md#race-plan-proposals)
- **Share race scenarios** is off by default. It shares saved scenarios, effort, weather and the weather note for selected races. The assistant may propose new scenarios. It cannot change existing scenarios or apply a scenario for you. [Race scenarios](features/agent-training.md#race-scenarios)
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
