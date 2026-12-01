# Changelog

Use the documentation link for the version you installed. Each release page includes its deployment bundle and verification report.

## Unreleased

- The release image now excludes pnpm’s native build tools and their vulnerable `tar` library. Self-hosters receive this security fix through the usual application upgrade. [Upgrade guide](https://github.com/bidulelabs/athlete-panel/blob/main/docs/development.md#coordinated-upgrades-and-plugin-activation)
- The calendar shows **Course analysis** only when you open a race event.
- The web app now uses Next.js 16.4.6, which includes fixes for seven moderate advisories affecting the 16.4.3 version shipped in Athlete Panel v0.6.0. Self-hosters receive the patch by installing the release containing this entry through the normal coordinated upgrade. [Upstream advisories](https://github.com/vercel/next.js/security/advisories) · [Upgrade guide](https://github.com/bidulelabs/athlete-panel/blob/main/docs/development.md#coordinated-upgrades-and-plugin-activation)
- In Calendar and Training plans, **View imported activity** and **Unlink activity** now sit directly under **Garmin linked** or **Apple Health linked**. Confirming an unlink clears the workout log, keeps the recording and makes **Link activity** available again.
- New agent connections default to **1 week** of access. The expiry menu also offers **1 month (30 days)** alongside 1, 4 and 24 hours. Upgrade web and worker together with the bundled Agent Bridge 2.7.0 composition. [Agent access](features/agent-training.md) · [Upgrade guide](development.md#coordinated-upgrades-and-plugin-activation)

## v0.6.0 (2026-12-01)

### Activity imports and calendar

- Choose Garmin, Apple Health or both during welcome setup, or add a provider later in **Settings → Activity sources**. The iPhone app Sync for Health imports Apple Watch workouts, GPX routes and running or cycling heart-rate zone data. A new recording links automatically when its sport and local day identify exactly one planned session and one compatible recording. Other matches can be linked by hand. [Activity source setup](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/first-time-onboarding.md) · [Apple Health import](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/apple-health-import.md)
- Open an activity in Calendar or Activities to see its local start time, recorded pace or speed, peak heart rate, elevation loss and available heart-rate zone charts. Apple Health routes can be downloaded as GPX. [Activity details](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/activity-summary.md#activity-details)
- Drag a planned workout or rest day to another date on the desktop calendar, or drop it between workouts to set their order. Workouts stay in their plan. Calendar preserves keyboard focus during a save and offers **Reload saved data** after a conflict or lost reply. Undo a move in **Training plans → Recent changes**. [Calendar drag and drop](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/training-workspace.md#dragging-scheduled-workouts)
- **Go to date** opens a month picker on desktop and phone. Select a day to jump to it under the sticky week heading. Week navigation keeps keyboard focus and uses your saved timezone and week start. Ongoing injury cards now run from their start date through today. Saving a future injury tells you when its first card will appear.
- Save an optional Garmin Personal API key expiry date during setup or in Garmin import. Calendar and Garmin import remind you starting seven days before that date. Existing keys start with an empty date. [Garmin key reminders](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/garmin-import.md#personal-api-key-expiry-reminders)

### Race preparation

- Upload a GPX course and use past GPX, FIT or manually timed reference efforts to estimate moving time. Course analysis shows route and elevation together, accounts for terrain and climbing, and flags estimates that extrapolate beyond your references. Recorded pauses are excluded when files are read, including previously imported files. Use moving time for manual entries. An unsaved terrain edit survives reference changes in the same tab. Reference efforts no longer return the redundant `comparison` field. [GPX course analysis](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/race-analysis.md)
- **Preparation** brings together the weeks until race day, your target, briefing and pacing by course section. It flags a plan for review when its course or target changes. **Race day** adds planned stops to moving time and shows arrival ranges, cutoff margins and what to carry for each leg. Set a start time, aid stations, drop bags and your own effort and weather assumptions. [Race preparation](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/race-preparation.md)
- Compare up to four **Scenarios** with the current plan. Each can vary effort, weather and station stops. Review changes in finish time, cutoff margins and water needs before applying a scenario. If the course or stations change, the tab flags affected scenarios for review. Applying a scenario can be undone in History. [Race scenarios](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/race-preparation.md#race-scenarios)
- Save products, tolerances and carry capacity in **Settings → Nutrition**. In the race plan, set hourly targets, plan food and fluids, and record what you actually took in a fueling rehearsal. The **Race card** brings your briefing, breakfast, aid stations, supplies, cues and recovery notes onto one printable page you can also download for offline use. [Nutrition planning](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/race-preparation.md#nutrition-in-the-race-plan) · [Fueling rehearsals](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/race-preparation.md#fueling-rehearsals) · [Race card](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/race-preparation.md#race-card)
- An agent you connect to a specific race can read its course summary and propose strategy, aid stations and nutrition alongside workouts and phases. You review the proposal and retain control of the target and station confirmations. Scenarios and effort and weather assumptions are owner-only. Reapprove an existing race connection to share fueling rehearsals. [Race assistant access](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/development.md#race-assistant-upgrade)

### Upgrade steps

- Keep a verified pre-upgrade backup and its matching release artifact. Upgrade the web app, worker and agent CLI together. Apply the migrations for Activity Records, Apple Health and Race analysis in the selected composition, refresh runtime schema grants, then restart and reload open browser tabs. The release image and updated lockfile also include the `cross-spawn` 7.1.2 security fix. [Coordinated upgrade procedure](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/development.md#coordinated-upgrades-and-plugin-activation) · [Security advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
- For Apple Health, configure an HTTPS address the iPhone can reach. To add zone charts to older workouts, enable **Heart** and **Workouts** in Sync for Health, set your thresholds in **Settings → Profile & zones**, grant full history access and choose **Resend the whole history**. [Apple Health setup and backfill](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/features/apple-health-import.md#heart-rate-zones)
- To roll back after saving race plans, race-scoped grants or proposals, nutrition profiles, scenarios or fueling rehearsals, restore the matching pre-upgrade backup. Earlier versions cannot read all of these records and their change history. [Race plans and grants](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/development.md#race-plan-upgrade) · [Race day](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/development.md#race-day-upgrade) · [Race nutrition](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/development.md#race-nutrition-upgrade) · [Effort and weather](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/development.md#race-effort-upgrade) · [Scenarios](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/development.md#race-scenario-upgrade) · [Rehearsals](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/development.md#rehearsal-upgrade) · [Nutrition profiles](https://github.com/bidulelabs/athlete-panel/blob/v0.6.0/docs/development.md#nutrition-profile-upgrade)

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.6.0) · [Documentation for v0.6.0](https://github.com/bidulelabs/athlete-panel/tree/v0.6.0/docs)

## v0.5.0 (2026-11-13)

- Training plans groups a plan's weeks into phases (base, build, peak, taper, recovery), each with an optional focus such as "VO2max" and optional weekly hours, distance and climbing targets that move in a straight line from the first week to the last; each week's target sits beside its planned total, can be set by hand and reset to calculated; a plan starting midweek shows calendar weeks apart from its own weeks. Phases stand on calendar dates, so one season can span several plans: moving a plan asks whether its own phases move with it, names any phase shared with another plan, which stays, and duplicating says phases are not copied. Charts draws a phase target as a band behind Training hours, Training by sport and Weekly climbing, with a Plan phases period that reaches future weeks. The Calendar week header names each hours figure (`Target 8–10 h · Planned 9 h · Recorded 7 h`), showing only those that exist, and keeps the target in place of No plan when a week has no workouts. Agents read the phases that touch their planning dates and, when a new connection allows phase changes (checked by default), propose phases within their proposal dates alongside the workouts they frame, for your review. Ask an agent to “Detail the whole plan” or to “Outline the season and detail the next two weeks”; either way you review one proposal. No SQL migration; upgrade web and worker together and reload open browser tabs.
- The default Docker worker now reaps orphaned child processes, preventing zombie accumulation from exhausting its process limit and breaking health checks. Managed installs receive the setting through the normal coordinated upgrade; adopted installs must first reconcile `init: true` into their saved worker configuration. See [worker process-reaping upgrade steps](https://github.com/bidulelabs/athlete-panel/blob/v0.5.0/docs/development.md#worker-process-reaping). Existing health checks and process limits are preserved; no database migration is required for this fix.

- Calendar accessibility: screen readers announce each day with its full date and the empty-day button with the short date. The first-workout message is a second-level heading under the page title. Shared buttons, toggles, switches, badges and tabs animate only color, border, focus ring and press movement. Rebuild/restart the application and reload browser tabs; no SQL migration or new permissions are required.

- Calendar date navigation stays visible while scrolling, with sticky desktop weekday labels aligned to the day columns. Desktop days offer **+ Add** below existing cards on hover or keyboard focus; phones retain their visible day add action. Today and date jumps reveal the requested day after its range loads. Rebuild/restart and reload browser tabs; no migration or configuration change is required.

### Upgrade steps

Earlier releases cannot read grants carrying the plan phase permission or phase proposals: rollback after those records exist requires the matching pre-upgrade backup. See [plan phase proposal upgrade guidance](https://github.com/bidulelabs/athlete-panel/blob/v0.5.0/docs/development.md#plan-phase-proposal-upgrade).

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.5.0) · [Documentation for v0.5.0](https://github.com/bidulelabs/athlete-panel/tree/v0.5.0/docs)

## v0.4.0 (2026-11-12)

- Removed the redundant Cycling & sleep page. The new Printable training week example prints planned sessions, intervals and strength exercises, with optional notes and browser PDF export. It ships disabled by default, and the Plugins page’s **Create with agent** dialog now suggests this example. Follow the [example activation guide](https://github.com/bidulelabs/athlete-panel/blob/v0.4.0/docs/development.md#printable-training-week-example) to enable it. Upgrades removing Cycling & sleep require the normal reviewed plugin-removal acknowledgement; no SQL migration or athlete-data deletion is involved.

- Calendar cards explicitly show completion, Garmin links, recorded results and planned values, including partial sessions performed on another day. Sea glass card colors, subtle status edges, emphasized recorded values and a separated source footer make completed and linked sessions easier to scan in both themes. Selection keeps an orange outline while preserving the status tint. Unlinked activities offer Link workout; narrower desktops use a drawer so calendar columns stay readable. New Garmin imports automatically link unique day/sport matches, respecting subtypes and replacing manual measurements while retaining status and annotations. Previously stored activities remain unchanged; newly imported older sessions are eligible, and automatic links can be undone. The inspector explains what Unlink clears and how to use Undo to restore a replaced manual log. Apply the additive Garmin staging and host audit-index migrations with the matched web/worker and composition through the [coordinated upgrade procedure](https://github.com/bidulelabs/athlete-panel/blob/v0.4.0/docs/development.md#coordinated-upgrades-and-plugin-activation), then reload browser tabs. Rollback after new completion metadata is saved requires the matching pre-upgrade backup.

- Agent workspace now focuses on Proposals and Connected agents, with Change history in a side panel and a consistently prominent orange Connect an agent button. Escape closes Undo confirmations while keeping either history panel open, including after a confirmation-backdrop click. Undo errors stay visible below the history header when reviewing later entries. Compact proposal previews show affected dates; full summaries remain visible in review. Permissions expand on demand, inactive connections start collapsed, and disconnecting explains its effect on pending proposals. Larger reviews defer their rows until expanded; filtering opens matching groups immediately for up to 200 matches and keeps broader results collapsed, and Apply names the complete change count. Rebuild/restart the application and reload browser tabs; no SQL migration, permission change or CLI update is required.

- Agent proposal review distinguishes workouts, races, goals and notes with labeled icons and theme-aware colors. The plan/proposal summary is visible at the top by default on desktop and phones. Review controls remain visible while scrolling, new items have simpler details, and search/type/action filters keep whole-proposal application explicit. Date search accepts the labels shown in the review as well as ISO dates. Applied proposals offer calendar navigation and undo; keyboard focus returns to Review when the dialog closes. Calendar goals retain their blue target treatment. Rebuild/restart the application and reload browser tabs; no SQL migration or new permissions are required.

- Charts adds six templates: Training hours, Training by sport, Workout heart rate, Weekly climbing, Resting heart rate and HRV, and Estimated training load. Training hours, Training by sport and Weekly climbing support selected sports grouped by day, week or month. Planned and recorded hours use the same filter; empty results identify the sport selection, and partial periods and missing measurements remain labelled. Sport bars remain visible in long daily views on phones. Arrow keys move the chart tooltip even while the mouse pointer rests on the chart. Activate Charts with the matching web/worker build through the [coordinated upgrade procedure](https://github.com/bidulelabs/athlete-panel/blob/v0.4.0/docs/development.md#coordinated-upgrades-and-plugin-activation), then reload open browser tabs; no SQL migration or athlete-data conversion is required.
- Agents can propose new races and dated goals, alone or with a training plan. New planning connections enable this by default with an option to turn it off; existing connections require fresh approval. You still review and apply every proposal, and duplicate events are blocked, including identical accented titles with different Unicode encodings.
- Health opens on the last 30 days. You can choose 7, 30 or 90 days and browse earlier dates without moving your planning calendar.
- Activities labels duration and distance totals as partial when measurements are missing. Each total shows how many activities lack that measurement.
- Garmin activity imports preserve elevation loss, maximum heart rate and time in five heart-rate zones when Garmin supplies them.
- Agent workspace lists pending proposals first and keeps applied and rejected proposals in a collapsible history.
- If only activity or health records change while an agent prepares a training proposal, you can review those changes alongside the proposal. You must acknowledge the differences before applying it.
- GitHub release pages show what changed and how to upgrade before the fresh install instructions.
- A workout interval can end when you press the lap button instead of after a time or a distance, for example an open warm-up. Workout details show it as “Until lap button”, and agents can propose it. Steps saved this way cannot be read by an older release, so roll back with the matching pre-upgrade backup.

### Upgrade steps

If an agent read planning context before the upgrade and still has an unsubmitted draft, have it read the context again before submitting.

For event proposals, update application and agent CLI source together and reload browser tabs. Use the normal coordinated upgrade procedure to record the new plugin composition; no SQL migration is added. Earlier releases cannot read grants carrying the new event permission or event proposals: rollback after those records exist requires the matching pre-upgrade backup. See [event proposal upgrade guidance](https://github.com/bidulelabs/athlete-panel/blob/v0.4.0/docs/development.md#event-proposal-upgrade).

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.4.0) · [Documentation for v0.4.0](https://github.com/bidulelabs/athlete-panel/tree/v0.4.0/docs)

## v0.3.0 (2026-11-02)

- Managed upgrades check public HTTPS access before entering maintenance. Deployment health requests identify themselves to proxies such as Cloudflare and explain HTTP 403 rejections.
- Owners can grant agents up to five calendar years of history reads and a separate planning period of up to one calendar year. Training changes still require owner review.
- Agent planning context includes daily health data for the latest seven days and weekly averages with measurement counts for earlier days in the approved period.
- Garmin continues scheduling recent imports after a failure and clears the retry status after a successful recent import.
- Editing a profile preserves fields you leave out. Editing a workout preserves its duration when you leave that field untouched.

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.3.0) · [Documentation for v0.3.0](https://github.com/bidulelabs/athlete-panel/tree/v0.3.0/docs)

## v0.2.0 (2026-10-30)

- Supported existing Compose installations can adopt the managed upgrade and recovery workflow.
- Training descriptions and notes support Markdown. Proposed training changes are grouped by week for review.
- Garmin import separates syncing recent data from refreshing a selected date range.

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.2.0) · [Documentation for v0.2.0](https://github.com/bidulelabs/athlete-panel/tree/v0.2.0/docs)

## v0.1.0 (2026-10-29)

- First public release of the single-athlete training workspace, with a calendar, workout logging, Garmin imports and owner-reviewed agent proposals.
- The Linux AMD64 deployment bundle installs the tested container image and includes tools for backup, upgrade and recovery.

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.1.0) · [Documentation for v0.1.0](https://github.com/bidulelabs/athlete-panel/tree/v0.1.0/docs)
