# Changelog

Use the documentation link for the version you installed. Each release page includes its deployment bundle and verification report.

## Unreleased

The **Power** tab of Charts is now **Cycling power**, and the section behind it is a plugin of its own. An installation that wants power on the run and not on the bike can leave it out: turning Cycling power off removes the tab and its section and leaves Volume, Load, HR & HRV and Zones untouched.

Every section of Charts now carries its own name above its content, so scrolling past **Load** or **Cycling power** tells you which chart you are reading even when it has nothing to draw yet.

The power curve itself now answers where you point at it: the watts and the duration appear on the drawing, with the planning range below it where the figure is extrapolated. On a phone, a tap on the curve holds its reading until the next tap. The arrow keys read the same points once the plot has focus. The duration pills, the **How long at how many watts?** panel and the **View values** table under the curve are gone — the curve answers at every duration it draws, not at seven. **Your model** is larger and shorter, and says in plain words what critical power and work capacity are.

### Upgrade steps

1. Source installations rebuild and run `pnpm db:migrate` to refresh the stored composition, then restart web and worker together and reload open tabs. The new Cycling power plugin ships enabled; Charts moves to 2.13.0 and the host API to 1.14.0. There is no new SQL migration and no permission change.

## v0.25.0 (2027-01-02)

[Workout and Activity details](https://github.com/bidulelabs/athlete-panel/blob/v0.25.0/docs/features/training-workspace.md#calendar-and-workout-design-refinements) show recorded values beside your plan and feedback on laptops. On wide screens, details open beside the calendar. On phones, logging controls stay within reach as you scroll. Open **More actions** in the header to edit a workout or unlink a recording.

- **Review a match before linking.** Compare [possible workouts for a recording](https://github.com/bidulelabs/athlete-panel/blob/v0.25.0/docs/features/activity-summary.md#activity-details) and check which manual entries the recording will replace. Before unlinking, you can see which log details and feedback will be cleared. The recording stays in your activity history.
- **Log strength sets from the [exercise list](https://github.com/bidulelabs/athlete-panel/blob/v0.25.0/docs/features/strength-history.md#intended-behavior).** Jump to an exercise, compare previous results, repeat the last set or correct an entry. Choose **Review log** to check the draft before saving the session.
- **Check power targets for a structured ride.** The [workout details](https://github.com/bidulelabs/athlete-panel/blob/v0.25.0/docs/features/training-workspace.md#cycling-power-prescriptions) separate the planned total from each step’s power target.

Upgrading from v0.24.0 requires no new SQL migrations or configuration changes. After the usual upgrade, reload open tabs.

## v0.24.0 (2026-12-31)

New recordings can complete workouts in the same main sport, even when the subtype differs or is missing. For example, a run recorded as Running can complete a Road running workout. If several recordings or workouts qualify that day, you choose the pair. For earlier imports, open the recording and select **Link a workout**. Changing a subtype within the same sport keeps the link.

[Review proposed changes](https://github.com/bidulelabs/athlete-panel/blob/v0.24.0/docs/features/agent-training.md#proposal-review-presentation) skips the chart when all edits fall on one day. When changes span multiple days, select **Daily chart** to compare current and proposed minutes. Each week’s chart starts closed on desktop and phones.

The public demo’s read-only proposal now matches the README. See how a shorter Thursday run, a Friday rest-day note and a shorter Saturday ride affect weekly training time and distances.

### Apple Health

Apple Health now matches a reliable heart-rate belt automatically, even when your watch adds a few readings. If sensors compete, [choose one for that workout](https://github.com/bidulelabs/athlete-panel/blob/v0.24.0/docs/features/apple-health-import.md#confirm-a-heart-rate-sensor) before pending readings expire. The review list shows only workouts with a sensor you can confirm. You can remove a match in workout details. Charts and authorized agents use per-second averages for qualifying high-rate recordings. Repeated GPS timestamps no longer erase reliable distance elsewhere in a recording.

Apple Health [counts matching workouts once](https://github.com/bidulelabs/athlete-panel/blob/v0.24.0/docs/features/apple-health-import.md#strava-copies) across distance sports, including rides, swims, runs and rows. It recognizes repeated Strava exports, recorded pauses and summaries of two consecutive segments, even when the last segment is short. When distances disagree over nearly identical intervals, it can keep the farther recording. Independent Strava workouts stay visible. If a later upload splits a combined match, you can undo the remaining match separately. To recheck older workouts after upgrading, keep both sources included and use **Resend the whole history** in Sync for Health.

### Upgrade steps

1. Before stopping the old worker, [finish pending Garmin activity scans and matching jobs](https://github.com/bidulelabs/athlete-panel/blob/v0.24.0/docs/development.md#workout-matching-by-main-sport). Resume paused scans and resolve failed imports. Keep a verified pre-upgrade backup and the matching release for rollback.
2. On a managed server, follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.24.0/docs/development.md#coordinated-upgrades-and-plugin-activation) with the [v0.24.0 bundle](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.24.0). The installer runs the migrator. For a [local installation](https://github.com/bidulelabs/athlete-panel/blob/v0.24.0/docs/development.md#updating-a-local-checkout), follow the backup and migration steps in the guide. For a manually managed source build, run `pnpm db:migrate` in maintenance after rebuilding. Migration refreshes the plugin composition and applies [Apple Health migrations 005 and 006](https://github.com/bidulelabs/athlete-panel/blob/v0.24.0/docs/development.md#apple-heart-rate-matching) when Apple Health is enabled.
3. Restart the matching web, worker and plugin manager builds together. Reload open tabs and update the agent CLI. To roll back, restore the pre-upgrade backup with its matching build. Older versions can reject new workout links and cannot enforce heart-rate sensor removals.

## v0.23.0 (2026-12-29)

**Agent workspace is now required.** If you disabled it, follow the upgrade steps below before installing v0.23.0. You still decide whether to connect an agent and which changes to approve.

[Review proposed changes](https://github.com/bidulelabs/athlete-panel/blob/v0.23.0/docs/features/agent-training.md#proposal-review-presentation) groups edits by week. Compare current and proposed training time across weeks, then open a week to inspect the daily chart and individual edits. You can compare both workouts when a sport changes and check sets, reps, equipment and load for strength sessions. On a phone, tap **Daily chart** for the day-by-day comparison. Filters only change what you see. Approval covers the whole proposal.

**Plugins** groups tools and integrations by sport. Search by name or filter by sport or status. In Calendar and Charts, sport details stay open when the same week refreshes and show the latest recordings.

### Activity sources

- In [Settings → Activity sources](https://github.com/bidulelabs/athlete-panel/blob/v0.23.0/docs/features/first-time-onboarding.md#settings-and-existing-installations), choose **Manage** to open a source or review connection settings. Disconnect and disable options appear below those settings.
- [Garmin, COROS and iGPSPORT](https://github.com/bidulelabs/athlete-panel/blob/v0.23.0/docs/integrations.md) show when data last arrived separately from connection status. Check Garmin key verification, review COROS activity and sleep imports independently, or recover missing iGPSPORT rides from FIT files. COROS asks before reconnecting sleep because that can reset tracking for workouts sent to the watch.
- [Apple Health](https://github.com/bidulelabs/athlete-panel/blob/v0.23.0/docs/features/apple-health-import.md#connect-the-iphone) shows the last workout upload, imported dates and latest batch together. Choose **View activities** to open your history or **Missing workouts?** for recovery steps. Before you [exclude a recording source](https://github.com/bidulelabs/athlete-panel/blob/v0.23.0/docs/features/apple-health-import.md#review-and-link-workouts), you can review the impact on workouts, plan links and saved readings. To restore available workouts, choose **Include** and then **Resend the whole history** in Sync for Health.
- Apple Health can now [match heart rate recorded by another app](https://github.com/bidulelabs/athlete-panel/blob/v0.23.0/docs/features/apple-health-import.md#heart-rate-from-another-source) when one continuous series agrees with the workout. The worker checks pending readings on its first enabled pass. If readings have expired, enable **Heart** and **Workouts** in Sync for Health, grant full history access and choose **Resend the whole history**.

### Upgrade steps

1. **Before upgrading from v0.22.0**, check **Plugins → Agent workspace**. If it is disabled, [re-enable it on the previous release](https://github.com/bidulelabs/athlete-panel/blob/v0.23.0/docs/features/plugins.md#contracts-and-constraints). The operator must stage and redeploy that release. Confirm **On now** before continuing.
2. Keep a verified backup and its matching release. For a managed server, follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.23.0/docs/development.md#coordinated-upgrades-and-plugin-activation) with the [v0.23.0 bundle](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.23.0). The installer refreshes the plugin composition. For a [source checkout](https://github.com/bidulelabs/athlete-panel/blob/v0.23.0/docs/development.md#updating-a-local-checkout), rebuild and run `pnpm db:migrate` in maintenance before restarting web, worker and any plugin manager together. Reload open tabs. This upgrade adds no SQL migrations.

## v0.22.0 (2026-12-29)

**Reconnect each agent once after upgrading.** Previous approvals, logging-only access and unfinished connection links expire. Earlier proposals stay in history. Ask for fresh proposals after reconnecting. Your training records and applied changes stay available.

Choose [an agent role](https://github.com/bidulelabs/athlete-panel/blob/v0.22.0/docs/ai-agents.md#reconnect-after-the-agent-bridge-3-upgrade) and review **Access boundaries** before approving. Previous restrictions do not carry over. You still review every proposed change.

- **Analyse** is read-only.
- **Plan** can propose training without logging workouts.
- **Full coaching** includes future coaching tools within your approved boundaries. It can share workout and strength logs, private notes, library files, individual heart rate readings and exact GPS routes. Routes can reveal your home.

**Renew** extends the current connection’s expiry. To change roles, disconnect and pair again.

The [threshold test guide](https://github.com/bidulelabs/athlete-panel/blob/v0.22.0/docs/ai-agents.md#check-a-threshold-test) covers Uphill Athlete aerobic and anaerobic tests. Apple Health now keeps matched heart rate readings for walks and hikes. To recover older tests, enable Heart and Workouts in Sync for Health, resend history and restart any open history review.

Hosted installation and recovery now recognize ARM64 images whose index omits the default v8 variant. The installer still verifies the exact image and rejects ambiguous matches.

### Upgrade steps

1. Verify a matching backup and follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.22.0/docs/development.md#agent-roles-upgrade). On a managed VPS, install the [v0.22.0 release bundle](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.22.0) manually. The installer runs the migrations. For a [source checkout](https://github.com/bidulelabs/athlete-panel/blob/v0.22.0/docs/development.md#updating-a-local-checkout), rebuild and run `pnpm db:migrate` in maintenance to refresh the plugin composition and apply Agent Bridge migration 010 if needed and 011 once. Restart web, worker and any plugin manager together. Reload open tabs.
2. On the agent machine, download the [trusted launcher](https://github.com/bidulelabs/athlete-panel/blob/v0.22.0/docs/ai-agents.md#keep-agent-tools-current) from the release assets once. It verifies and updates the client and skills for your installed server. If you use an older standalone client, follow `/agent-setup/start.md` on your instance to download the matching CLI.
3. Run `node athlete-panel.mjs --url ORIGIN connect` with your instance address in place of `ORIGIN`. Check the role, dates and data before approving in the browser. Restoring a backup also revokes connections and closes pending pairing links.

## v0.21.2 (2026-12-27)

Apple Health now recognizes more [Strava copies](https://github.com/bidulelabs/athlete-panel/blob/v0.21.2/docs/features/apple-health-import.md#strava-copies) when apps count pauses differently, including long stops and runs where Strava omits some stopped time. It also checks repeated exports with small differences in start time or indoor classification.

Athlete Panel keeps the original recording’s sport, duration and heart rate. Matched copies stay out of Activities, Calendar, weekly totals and new agent history reads. Strava-only sessions and uncertain matches stay visible. You can restore a hidden copy in **Training plans → Recent changes → Undo**.

### Upgrade steps

1. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.21.2/docs/development.md#coordinated-upgrades-and-plugin-activation) with the [v0.21.2 release bundle](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.21.2) or the [source upgrade instructions](https://github.com/bidulelabs/athlete-panel/blob/v0.21.2/docs/development.md#updating-a-local-checkout). This patch adds no SQL migration or plugin composition change.
2. To recheck older Apple Health workouts, keep both apps included under **Recording sources** and use **Resend the whole history** once in Sync for Health after upgrading, even if you already resent them on v0.21.1. No iPhone permission change is needed.

## v0.21.1 (2026-12-27)

When Strava and another app save the same workout to [Apple Health](https://github.com/bidulelabs/athlete-panel/blob/v0.21.1/docs/features/apple-health-import.md#strava-copies), Athlete Panel keeps the other app’s recording for a clear one-to-one match, even if Strava arrived first. Strava-only workouts still count. Uncertain matches and manually linked Strava workouts stay visible.

Open **Training plans → Recent changes** to review matches. Use **Older** and **Newer** to find entries beyond the first 50. **Undo** restores a hidden Strava workout and keeps it separate on future uploads.

### Upgrade steps

1. All installations need the Training 2.66 plugin composition refresh, even if Apple Health is disabled. For managed installations, use the [v0.21.1 release bundle](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.21.1) and follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.21.1/docs/development.md#coordinated-upgrades-and-plugin-activation). For [source installs](https://github.com/bidulelabs/athlete-panel/blob/v0.21.1/docs/development.md#updating-a-local-checkout), rebuild, run `pnpm db:migrate` to refresh the stored composition and runtime permissions, then restart web, worker and any plugin manager together. Reload open tabs. There is no new SQL migration.
2. To check older Apple Health imports, include both apps under **Recording sources**, then use **Resend the whole history** once in Sync for Health. You can leave Strava’s **Send to Health** enabled.

## v0.21.0 (2026-12-27)

Compare your training with the goals you set, see how conditions affected a ride or race, and review a week of coaching changes in one place.

### Training and recovery

- Set a [phase objective](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/phase-objectives.md) in Training plans. Check [outcomes](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/training-outcomes.md) against the original baseline, see which tests qualified and record a follow-up. Open **By sport** in Calendar or Charts to check running time and downhill practice. Review the impact of a proposed [workout substitution](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/multisport-load.md) before approving it.
- Mark a [repeatable test](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/workout-benchmarks.md) in a workout, exercise or recording. Compare power, climb times or a first set and schedule a retest. Check [previous strength sets](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/strength-history.md) when choosing a weight. Log holds, reps per side and loads per item.
- [Compare two recordings](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/activity-comparisons.md) over the same distance, duration or climb. Check how stops and [warm or mild conditions](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/effort-conditions.md) affected the comparison. Record [what limited you](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/reported-feedback.md) even without a watch.
- Use **Correct sport** in Calendar or Training plans to [fix a completed or partial workout](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/training-workspace.md#correct-a-recorded-workout-sport). Keep its results and compatible recording, or undo the correction.

### Races and cycling

- [Compare race editions](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/race-comparisons.md) across matched terrain, with official, manual and watch times shown separately. Pace charts leave gaps near stops. In Nutrition and Race Review, compare [actual fueling](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/fueling-rehearsals.md) with the plan, review stomach comfort and decide what to rehearse before race day.
- Zoom into a [recorded ride](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/activity-track-charts.md) to see local averages, route details and lap gradients. Average speed now agrees with the speed graph. **Charts → Power** shows your [power curve](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/power-curve.md), distinguishes recorded efforts from estimates and explains when it uses your profile FTP.
- On a cycling course, optionally [plan for wind, temperature and rain](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/cycling-race-pacing.md). Forecasts are off by default. Enabling them in a browser shares its IP address, user agent and one rounded course location with Open-Meteo. The plan flags forecasts older than 12 hours.
- In **Review**, compare each section’s watts and remaining work capacity with the [plan saved when you started the review](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/decisions/072-frozen-pacing-review.md). Try today’s plan alongside it. Older reviews use the current plan. Missing power readings stay blank.

### Agents and account access

- New private connections start with **Full coaching** for 30 days. [Review past workouts and plan future sessions](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/agent-training.md#workout-dates) with one connection. Check dates, private notes and race permissions before approving. In **Connected agents**, [renew the same access](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/agent-training.md#renewing-a-connection) or open **Access details** to change workout dates.
- Ask for a [weekly review](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/ai-agents.md#review-a-week-on-request) or [progress assessment](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/ai-agents.md#assess-progress-on-request). Advice stays in chat. In Agent workspace, [review edits together](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/agent-training.md#proposal-review-presentation), including sport corrections, [Garmin matches](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/agent-training.md#garmin-workout-matches) and recovery changes. You can skip a match and keep the other edits. If a response is lost, **Reload saved data** checks the saved decision without resubmitting it.
- Ask an agent to [investigate unexpected behavior](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/ai-agents.md#troubleshoot-a-problem) using the installed web build’s commit when available. It can draft a bug report or feature request for you to review before sharing. Connecting requires no source download.
- On new private installations, use the installer’s one-time code within 24 hours to [create a password](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/features/owner-sessions.md#password-setup-and-changes). **Settings → Change password** signs out other devices. Existing passwords still work. Browsers without Web Locks keep the original 400-day cookie expiry.

### Upgrade steps

1. Before upgrading from v0.20.0, keep a verified backup and its matching build. Use the [v0.21.0 release bundle](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.21.0) and follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local update](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/development.md#updating-a-local-checkout). For source installs, rebuild and run `pnpm db:migrate` to apply the password, power recording, workout review and race migrations and refresh plugin composition and runtime permissions. Restart web, worker and any plugin manager together. Worker logs now include the error type and available code for unexpected job and Garmin import failures.
2. If you use external ingress or a customized Caddyfile and want forecasts, allow `https://api.open-meteo.com` in the existing `connect-src` policy. The shipped Caddyfile already includes it. Reload open tabs. Older activity recordings may need reimporting for elapsed-time comparisons.
3. [Refresh the standalone CLI, setup guide and skills](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/development.md#troubleshooting-an-installed-build) together. Refresh history and planning data, file and rehearsal references and older weekly drafts. [Reopen pending Garmin matches](https://github.com/bidulelabs/athlete-panel/blob/v0.21.0/docs/development.md#garmin-workout-match-upgrade) before applying them. Existing grants keep their dates and permissions. To add permissions for benchmarks, comparisons, feedback, race intake, objectives, outcomes, workout corrections or matches, reconnect and review the new choices. No new Garmin connection is required.

## v0.20.0 (2026-12-26)

You can now review a season of races in one proposal, compare recorded efforts and plan cycling races with power targets. You can also set up COROS and iGPSPORT from Activity sources.

### Race history and coaching

- [Add a past race](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/race-history.md#add-past-race) from a run, pasted results or manual details. Check for duplicates and compare official times with watch totals. [Published results](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/race-results.md#published-results) keep overall, gender and category places separate and show source corrections.
- [Review a season import](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/ai-agents.md#review-a-season-import) to compare races, recording links, GPS requests and official results across revisions. Resolve conflicts and approve selected rows together. You get a receipt and can undo the import. Open [waiting proposals](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/race-overview.md#proposal-status) from History or Overview. Duplicate drafts require a revision or a retry after rejection.
- [Save a Garmin track](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/race-matching.md#garmin-track-retention) when confirming a recording, skip it per race or request one for an older run. Saved tracks work while sync is paused. Queued downloads stop if agent access expires or is revoked.
- [Analyze a race](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/race-recording-data.md#analysis-tab) with synchronized route and charts. Compare [splits](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/race-splits.md) by kilometre, mile, half, climb or descent. Other measurements remain available through GPS gaps. Open the recorded interval behind a [proposed lesson](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/ai-agents.md#compare-recorded-intervals). Approving lessons alone leaves official results unchanged. Pacing changes preserve gear, aid stations, nutrition and cutoffs.

### Cycling

- Choose **Cycling** for a race and open [Pacing](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/cycling-race-pacing.md) for section power targets and a finish estimate. The model uses three rides with hard efforts of 2 to 20 minutes or falls back to your profile FTP with wider uncertainty. Review the rides, descent speeds and assumptions behind the estimate.
- [Trainer](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/trainer-control.md) now saves power second by second. New Trainer and iGPSPORT recordings contribute to cycling race pacing. Reimport older iGPSPORT rides to add sensor samples and laps.
- Open [Track](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/activity-track-charts.md) on a recorded ride to compare speed, heart rate, power, cadence and elevation by time or distance. Select a stretch to see its route and averages. Check laps, power and cadence zones, and gaps in sensor readings.

### Activity sources

- Use **Set up** in Welcome or **Settings → Activity sources** for Garmin, Apple Health, COROS and iGPSPORT. New installations start with all four off. Existing installations retain their choices and data. Confirm before disconnecting COROS, iGPSPORT or Apple Health or replacing an Apple Health token.
- [COROS](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/coros-import.md#enable) supports FIT files, Training Hub activities and official MCP health data. You can copy heart rate settings and optionally send workouts without notes. [Health](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/health-history.md) and [Charts](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/features/charts.md) identify the watch used. Weekly averages use the watch with the most nights.
- [iGPSPORT](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/integrations.md#igpsport-integration) supports account sync and USB FIT imports. Download GPX from rides with saved tracks. **The unofficial [iGPSPORT](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/decisions/059-igpsport-stored-credential.md) and [COROS Training Hub](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/decisions/058-coros-unofficial-api.md) connections store encrypted account passwords on your server.** Use unique passwords. FIT imports need no account.
- Long imports now renew their background jobs while running. Previously saved activities need no reimport to fix an expired job.

### Upgrade steps

1. Before upgrading from v0.19.0, keep a verified backup and matching build for rollback. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local update](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/development.md#updating-a-local-checkout). For source installs, rebuild and run `pnpm db:migrate` before restarting web, worker and the new [plugin manager](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/development.md#managed-integrations) together. Manual Compose installations must start the manager service. Check **Plugins** for outstanding requests.
2. Reload open Trainer tabs to start saving power. Refresh older interval links after the [recording update](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/development.md#race-recording-upgrade). Refresh the standalone agent and training skills. On Windows, saved connections work again. If setup previously failed, remove the old entry in **Connected agents** and reconnect.
3. Existing agent grants stay unchanged. Review the defaults before approving a new Full coaching connection. Eligible connections can propose past races and share published results and runner references. Eligible private connections also preselect recording and sensor access, interval and split comparisons and [proposal status](https://github.com/bidulelabs/athlete-panel/blob/v0.20.0/docs/development.md#race-proposal-status-upgrade). Reconnect to opt in on an existing grant.

## v0.19.0 (2026-12-23)

You can now find past races, match them to recordings and save official results, even if you raced without a watch or a training plan.

### Races

- [Race overview](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/features/race-overview.md) shows what’s left to prepare, your opening effort on race day and which results still need recording. Open a pending proposal and return to the same race after review.
- Use [Find matching activities](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/features/race-matching.md) to review up to 20 races at once. Each recording can belong to one race. You can save the route separately from the official course. Garmin downloads a missing track only when you confirm the import or apply a proposal that includes it. You can reuse the saved GPX for past efforts.
- [Record result](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/features/race-results.md) saves your official time, placing, partial distance and lessons. Race history and **Your year** prefer official time when available. The overview keeps reported partial distances separate from recorded measurements.
- Search [Race history](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/features/race-history.md) for missing results or recordings, review season totals and compare confirmed editions. You can correct an activity’s sport without reopening its details. **Open calendar** is now in the selected race’s details.

### Coaching and workouts

- **New private Full coaching connections can search and download all active workout PDFs and images**, including files you add later. Turn off [Read the full file library](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/ai-agents.md#workout-attachments) to limit sharing to selected files. You review proposals to replace or detach files and confirm permanent deletions separately.
- With Race analysis enabled, new private Full coaching connections can [match all past races](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/ai-agents.md#match-past-races) through the approval date and propose recording links and route imports. [Race history and result metrics](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/ai-agents.md#read-race-history) default to January 1 through approval. You can narrow access before connecting. You decide whether to apply [draft results and suggested lessons](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/ai-agents.md#draft-a-race-result). Assistants can [read race overviews](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/ai-agents.md#read-a-race-overview) within their existing permissions.
- [Garmin and Trainer recordings](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/features/activity-summary.md#automatic-linking-and-undo) link automatically when both clearly match the same cycling workout. Use **Undo** in the notification or **Ride recordings** in Calendar or Training plans. Ambiguous matches wait for review.
- When several requests detect an expired login, the workspace clears the [saved calendar](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/features/offline-calendar.md) once and returns you to sign-in.

### Upgrade steps

1. Keep a verified backup and the matching previous release. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local checkout update](https://github.com/bidulelabs/athlete-panel/blob/v0.19.0/docs/development.md#updating-a-local-checkout). The migration step applies **Activity Records migration 008** and updates the plugin versions. For manual source deployments, rebuild and run `pnpm db:migrate` before restarting web and worker together. Existing combined rides need no reimport.
2. Refresh the standalone CLI and training skills from your updated instance or checkout. Existing connections keep their permissions. Reconnect only if you want to grant the new access. Review **Customize permissions** before approving.

## v0.18.0 (2026-12-21)

Season opens on your current training week. You can compare planned and recorded time, jump from a race to its training week, and review what a new Full coaching connection will share.

### Training plans and races

- In [Training plans](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/features/training-workspace.md#training-plan-overview-and-review), review or log today’s sessions and open the week in Calendar. Choose a week on the **Training timeline** with the pointer or arrow keys. Expand **Week workouts** to plan or move sessions, or **Phases & targets** to adjust the block.
- Select the plan title to switch plans or create one. **Plan actions** holds plan details, recent changes and the file library when available. Workouts scheduled beyond the next plan’s start stay visible in the original plan without inheriting the new plan’s targets. New phases start after the last phase or on the plan’s first day.
- The [Season planner](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/features/race-preparation.md#season-block) separates races that fall close together. Open a race from the timeline or return to its training week, even when the taper ends before race day. The trail overview connects the elevation profile, estimated arrivals and training week. After editing a station, you return to the course.
- [Course edits](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/features/race-analysis.md) stay with the race when you switch tabs. You can confirm a first course when you’ve only saved a goal or gear. Save a Preparation draft before editing the same plan elsewhere. Road races copy briefings only.
- The race selector now includes the year. On the [Review tab](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/features/race-preparation.md#review-tab), you can distinguish planned nutrition from what you consumed. Comparisons appear only when the necessary data is available.

### Workouts and coaching

- When a Garmin or Apple Health recording matches a Trainer ride, [Activities and the Trainer ride summary](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/features/activity-summary.md#trainer-and-watch-recordings) now offer **Combine rides** and **Keep separate**. You can review existing rides without importing them again.
- **New [Full coaching connections](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/ai-agents.md#propose-training-changes) share private notes by default.** Injury management covers the past year. All advanced race options start enabled for the next five eligible races. On private instances, assistants can propose new PDFs and images. You still choose which existing library files to share. Review **Customize permissions** and **Prepare a race** before approving.
- An assistant connected to a race can [propose a past effort](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/ai-agents.md#prepare-a-race-with-an-assistant) from a Garmin run or hike with a GPS track, as it can with Apple Health. Keep Garmin connected and imports active. The app reads the track when the assistant proposes the effort.

### Upgrade steps

1. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local update](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/development.md#updating-a-local-checkout). For source installations, rebuild and run `pnpm db:migrate` before restarting web and worker together. This records the new Garmin, Race analysis, Activity records and Agent Bridge versions. There is no new SQL migration.
2. Update the CLI and training skills from your instance or checkout. Existing connections keep their access and may appear as **Customized**. Reconnect only if you want to grant the new defaults.
3. To use [previously imported Garmin activities](https://github.com/bidulelabs/athlete-panel/blob/v0.18.0/docs/development.md#agent-garmin-routes-upgrade) for race estimates, choose **Refresh date range** and select **Activities** for the relevant dates.

## v0.17.0 (2026-12-20)

You can now move between four main views, log a workout from its details and review PDFs and images proposed by your assistant.

### Navigation

- [Calendar](https://github.com/bidulelabs/athlete-panel/blob/v0.17.0/docs/features/sidebar-facts.md) includes Activities, **Season** brings together training plans and races, **Progress** groups Training charts with Health & Recovery, and **Assistant** opens Agent workspace. On phones, all four stay in the bottom bar. The bar and chart shortcuts can wrap to two rows with larger text.
- Find **Settings** and other tools below the desktop navigation or under your phone avatar. Open **Activity sources** to manage Garmin and Apple Health, or **Plugins** just below it. Existing bookmarks still work. Settings and Races tabs stay in view, and all four race nutrition phases fit in two rows on narrow screens.
- Shortcuts show today's training, the next race, last night's sleep, pending proposals and the last Garmin sync when available. Open the account menu for privacy information, theme and sign-out.

### Workouts and activities

- Open a workout in Calendar or Training plans. Choose **Complete as planned** to use the scheduled date and planned totals, or **Log workout** to enter actual results. The controls stay within reach as you scroll. You can edit or undo the result in workout details. If you lose your connection in Training plans, you can still draft changes and save after reconnecting.
- Calendar no longer repeats today's sessions above the week or shows a completion button on every card. Find your year recap beside **Add workout**. On phones, tap the trophy for the recap or the plus to add a workout.
- With a [smart trainer](https://github.com/bidulelabs/athlete-panel/blob/v0.17.0/docs/features/trainer-control.md#starting-the-ride) connected, **Resume** waits for a new reading above 0 W before restarting the timer. The trainer button includes **Disconnect** and the flag is labelled **Finish**.

### Profile and coaching

- In **Settings → Profile & zones**, record the source and date of your heart-rate zones, resting heart rate and maximum heart rate. Choose **Tested**, **Device estimate** or **Entered**. Changing a value without updating its source and date clears that information. With Full coaching, an assistant can read and propose sources for your review.
- An assistant can propose [PDFs and images](https://github.com/bidulelabs/athlete-panel/blob/v0.17.0/docs/ai-agents.md#workout-attachments) for workouts, exercises and logs. Choose which library files it can reference and preview new uploads before accepting.
- An assistant can suggest a past run or hike for a race estimate from your entire shared activity history. The list now holds up to 200 activities with routes, up from 50. Connections without activity history keep their existing date limits.
- An assistant can propose changes to a race or goal. Review the old and new values for each change to the title, date, type, priority or notes. Races saved without a type show **Trail** as the previous value.

### Upgrade steps

1. Keep a verified backup and the matching build for rollback. Older versions cannot read profiles with [heart-rate sources](https://github.com/bidulelabs/athlete-panel/blob/v0.17.0/docs/development.md#threshold-source-upgrade) or proposals that [edit races and goals](https://github.com/bidulelabs/athlete-panel/blob/v0.17.0/docs/development.md#agent-event-update-upgrade).
2. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.17.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local update](https://github.com/bidulelabs/athlete-panel/blob/v0.17.0/docs/development.md#updating-a-local-checkout). For source installations, rebuild and run `pnpm db:migrate` before restarting web and worker together. This records the updated plugin versions even if Agent Bridge is disabled. With Agent Bridge enabled, it also applies [migration 007 for proposal files](https://github.com/bidulelabs/athlete-panel/blob/v0.17.0/docs/development.md#workout-files-upgrade). Reload open tabs and open Calendar online once on each device.
3. Refresh the CLI and training skills from your instance or checkout. **Existing connections allowed to create races and goals can now propose edits within their dates.** Review **Create and change races and goals** under **Assistant → Connected agents** and disconnect any connection you no longer want. Each edit still needs your approval. To allow file proposals, approve a new connection and select **Allow PDF and image proposals**.

## v0.16.0 (2026-12-19)

You can now mark today's workout complete from Calendar, take a circuit PDF to the gym and save an indoor ride directly from Trainer.

### Workouts and activities

- Calendar shows today's planned sessions above the current week, with duration, distance, climbing and main effort. Choose **Open session** to see the workout or **Mark completed** to log it in one tap.
- You can also mark a past session complete from its Calendar card or workout details. The log uses the planned date, duration, distance and elevation gain. Use **Edit completion** to add effort or notes, or undo the entry in **Recent changes**. A matching Garmin or Apple Health recording replaces the planned values when it arrives.
- **Activities** shows how many planned sessions have no log and how many imports have no linked workout. Select a count to review the sessions. Hand-entered sessions appear as **Manual**.
- Attach [PDFs, photos and animated GIFs](https://github.com/bidulelabs/athlete-panel/blob/v0.16.0/docs/features/workout-files.md) to a workout or individual exercise before training or in the log. Reuse files from **Training plans → File library**. Calendar saves preparation files for offline viewing.

### Indoor rides

- [Trainer](https://github.com/bidulelabs/athlete-panel/blob/v0.16.0/docs/features/trainer-control.md) shows target and actual power, time left, upcoming intervals and a colour-coded profile. Pair a Bluetooth heart rate strap or watch, or ride without one.
- [During a ride](https://github.com/bidulelabs/athlete-panel/blob/v0.16.0/docs/features/trainer-control.md#changing-the-ride), tap **∞** to extend an interval, edit an upcoming effort for this ride, follow live graphs or use full screen. Compatible trainers also offer manual resistance and heart-rate-guided ERG (HR+). Editing or deleting the workout in another tab leaves the ride intact.
- Trainer saves finished rides, including partial workouts. Review matching watch imports in the ride summary or Activities, even across midnight. Calendar reflects corrected watch distances and lists a recording separately if you change its sport.

### Race preparation and plans

- Your race plan goal appears next to the countdown on **Preparation** and on each **Season** card with a goal.
- **Races** shows **Season** from your first race, including on phones. The timeline starts with the first phase of your active plan, or today without a plan. It marks the current week. Hover over a race or focus it to see its date.
- **Plans** opens with the same timeline showing your active plan's phases, your races and today.

### Coaching permissions

- A new **Full coaching** connection can propose changes to [goals and heart rate settings](https://github.com/bidulelabs/athlete-panel/blob/v0.16.0/docs/features/agent-training.md#goals-and-heart-rate-settings), including zones, resting heart rate and maximum heart rate. Review the old and new values before applying each proposal.

### Upgrade steps

1. Keep a verified backup and the matching release for rollback. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.16.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local update](https://github.com/bidulelabs/athlete-panel/blob/v0.16.0/docs/development.md#updating-a-local-checkout). For source installations, rebuild and run `pnpm db:migrate` before restarting web and worker together. This applies Training migration 004 and Activity Records migration 007 and records the updated plugin versions, [even if Trainer is disabled](https://github.com/bidulelabs/athlete-panel/blob/v0.16.0/docs/features/trainer-control.md#upgrading-trainer).
2. Check [proxy limits and storage for workout files](https://github.com/bidulelabs/athlete-panel/blob/v0.16.0/docs/development.md#workout-files-upgrade). Allow space for larger backups. Reload open tabs and open Calendar online once on each device before using files offline.
3. Update the CLI and training skills from your instance or checkout. Existing connections keep their permissions. Previous Full coaching connections now appear as **Customized**. To allow profile changes, [approve a new connection](https://github.com/bidulelabs/athlete-panel/blob/v0.16.0/docs/development.md#agent-profile-update-upgrade) with **Full coaching** or select **Allow proposals to change goals and heart rate settings** under **Customize permissions**.

## v0.15.0 (2026-12-17)

You can now plan strength workouts around the equipment you have, choose a simpler race plan for road events and review how past runs or hikes affect your estimated finish time.

### Equipment and workouts

- In [**Settings → Coaching → Training equipment**](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/ai-agents.md#training-equipment), save locations, quantities, weights and preferences. You can enter fractional weight increments, rename a location or archive it.
- Choose a location for a workout and equipment for each exercise. The editor and proposal review flag shortages. When logging, record the equipment and total weight you actually used. You can enter the total yourself if individual weights are missing.
- On a [smart trainer](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/features/trainer-control.md#starting-the-ride), **Start ride** sets resistance immediately. The timer waits for the first reading above 0 W so you get the full first interval.

### Race preparation

- Choose **Road** or **Trail** when adding or editing a race. A road race shows **Preparation** and, once the race date arrives, **Review**. Existing races start as trail races. Switching back to **Trail** restores your saved course and race day details.
- For trail races, open **Scenarios** and **Nutrition** under **Preparation** and print the race card from **Race day**. Old tab links still work. Explore the course map in full screen and move the cursor manually along the route or profile.
- [Race briefings](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/features/race-preparation.md) are shorter. Pacing shows only planned sections. New agent proposals omit assumptions and open questions and limit the briefing to 1,500 characters. Previously saved plans and proposals retain their content.
- An agent connected to a race can propose [past efforts](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/features/agent-training.md#past-efforts) from imported runs and hikes with routes. Compare finish estimates before applying the proposal. To remove an effort later, use **Course**. History records the change without an undo action.

### Agent access and coaching

- [Connection links](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/ai-agents.md#connect-an-agent) fill in the approval code even after sign-in. Check it against your chat or terminal before approving. You can still type the code from an older link.
- New connections share all available history by default. **Plan** and **Full coaching** can propose changes from the approval day onward, including after a selected race. The connection still expires. Full coaching can also use and propose changes to your equipment and locations.
- Agents can rename plans with logged workouts and edit descriptions with notes access. The start date stays fixed. The [coaching guides](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/ai-agents.md#how-the-coach-adapts-training) expand guidance for road, trail, mountain and ultra running, including returning after a break and checking weekly totals against the proposed progression.

### Upgrade steps

1. Keep a verified backup and its matching release for rollback. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local update](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/development.md#updating-a-local-checkout). Run the normal `pnpm db:migrate` step to record plugin versions before restarting the web app and worker. There is no new SQL migration. Rebuild source installations to pick up Vite 8.3.7 for CVE-2026-140097.
2. Reload open tabs and update the CLI and training skills from your instance or checkout. Existing connections keep their dates and permissions. Reconnect to opt into [open-ended planning](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/development.md#open-ended-agent-dates) or share equipment.
3. If you share race scenarios, ask your agent to read the updated [course summary](https://github.com/bidulelabs/athlete-panel/blob/v0.15.0/docs/development.md#agent-past-efforts-upgrade) and regenerate any pending proposals that depend on it.

## v0.14.0 (2026-12-15)

You can now [connect an agent](https://github.com/bidulelabs/athlete-panel/blob/v0.14.0/docs/ai-agents.md#connect-an-agent) without cloning Athlete Panel. Your agent can use workout feedback, recorded strength results and decisions you approve to adapt future training.

### Connect and review

- In **Agent workspace → Connect an agent**, copy the message into your AI chat and approve access in your browser. The agent needs Node.js 22.13 or later and access to your instance. The optional terminal command checks the download’s SHA-256 before connecting. Disconnecting through the CLI blocks pending proposals even if access has expired.
- Choose **Analyse** for history, **Plan** for training proposals or **Full coaching** for follow-up. You can share recorded sets and loads separately from prescribed exercises. Existing connections keep their permissions and may appear as **Customized**. Sharing additional data requires a new approval.
- In the [public demo](https://github.com/bidulelabs/athlete-panel/blob/v0.14.0/docs/features/public-demo.md#agent-connections), try an agent for up to an hour. Only the browser session that approved it can review, apply or reject its drafts. Applied changes and saved coaching decisions are shared. Use made-up data. The sample proposal and coaching history are read-only.

### Coaching and workout feedback

- Set ambition and exercise variety in **Settings → Coaching**. The [updated coaching guidance](https://github.com/bidulelabs/athlete-panel/blob/v0.14.0/docs/ai-agents.md#how-the-coach-adapts-training) asks your agent to explain how recent progress and current limits shape the plan, keep useful benchmarks and pause affected progressions when symptoms worsen.
- Review a proposed [coaching decision](https://github.com/bidulelabs/athlete-panel/blob/v0.14.0/docs/features/adaptive-coaching.md#decision-memory) before applying it. You can hide saved decisions from future agent reads in **Settings → Coaching**. Undoing a proposal also removes its decision from future reads.
- Track up to 200 updates per injury in Settings and optionally log how a workout felt or where you noticed discomfort. Full coaching can propose deleting an injury. You confirm each deletion separately.
- Switching Settings tabs keeps unsaved coaching preferences. Leaving an edited injury update prompts you to confirm. If someone edits a workout log on another device, compare the saved feedback with your draft before saving or skipping the workout.

### Upgrade steps

1. Keep a verified backup and the matching previous release. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.14.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local update](https://github.com/bidulelabs/athlete-panel/blob/v0.14.0/docs/development.md#updating-a-local-checkout). The normal migration step refreshes the installed plugins and applies [Agent Bridge migration 006](https://github.com/bidulelabs/athlete-panel/blob/v0.14.0/docs/features/adaptive-coaching.md#verification-and-release-details) before the web app and worker restart. For a manual upgrade, run `pnpm db:migrate` during maintenance.
2. Reload open tabs and use the updated CLI and training skills from your instance or checkout. Custom deployments must serve `/agent-setup/` from the matching web build. The standard build includes these files. Each instance has its own connection.
3. If you need to roll back, restore the previous release and its matching backup together.

Public demo operators should update the web app and seed together through the [demo release workflow](https://github.com/bidulelabs/athlete-panel/blob/v0.14.0/docs/demo-deployment.md). Agent history reads count toward demo request limits. Each browser session can use up to 8 MiB of the 32 MiB shared agent storage. Private installations need no demo configuration changes.

## v0.13.0 (2026-12-14)

**Agent workspace** now lets you compare an assistant’s revised proposal with its earlier draft. Workout details put the main effort first, and you can review conflicting edits before saving a workout or completion log.

### Proposal inbox

- [**Needs review**](https://github.com/bidulelabs/athlete-panel/blob/v0.13.0/docs/features/agent-training.md#proposal-inbox) updates as proposals arrive. Search by title or summary, filter for revisions and choose **Compare with previous**. After seven days, proposals move to **Expired** and stay readable.
- Applying a revision moves its earlier active drafts to **Superseded**. You can select several proposals to reject together and check the full list before confirming. Undoing a change updates **Past proposals**, even on pages you already opened.
- Added and removed items each appear in one row. Expand **Show fields** for details. Changed items still show each edited field. **Change history** marks only the changes you undid.

### Workouts and calendar

- [Workout details](https://github.com/bidulelabs/athlete-panel/blob/v0.13.0/docs/features/training-workspace.md) match Calendar totals, pair each effort with its recovery and show short intervals in metres or yards. Each workout opens at the top, even offline. You can review the full workout before linking a recording.
- **Log completion** keeps your draft when you switch to **Skipped**, asks before discarding edits and confirms saved times under a minute. If another device changed a workout or log, [compare both versions](https://github.com/bidulelabs/athlete-panel/blob/v0.13.0/docs/features/training-workspace.md#draft-revision-and-refresh-recovery) and choose what to keep. **Retry reviewed save** repeats your choices if the connection drops.
- Calendar editors keep keyboard focus. Week summaries scroll into view on phones. Settings keeps drafts across tabs, and switching races or leaving through the sidebar or browser history asks before discarding edits. Invalid titles and heart rate zones point to the field to fix.
- Cycling previews show shorter FTP percentages for watt ranges. Downloaded ZWO files keep the original targets and instructions.

### Setup, charts and demo

- Sign-in puts recovery help under **Forgot your password?**. Welcome setup has shorter instructions. [Garmin import](https://github.com/bidulelabs/athlete-panel/blob/v0.13.0/docs/features/garmin-import.md) shows **Connect Garmin** first and reveals import details after you save a key.
- Chart labels are easier to read in both themes. Dates stay visible as tables scroll, and you can select a day on the year heatmap by touch or keyboard.
- Local demo setup now uses the athlete’s Paris date around midnight.

### Upgrade steps

1. Keep a verified backup and its matching release. Store any fitness exports you need separately. New images and source backups exclude additional local settings and fitness files, including ZWO exports. Existing backups remain readable.
2. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.13.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local update](https://github.com/bidulelabs/athlete-panel/blob/v0.13.0/docs/development.md#updating-a-local-checkout). Upgrade the web app, worker and CLI together. The normal migration step applies Agent Bridge [migration 005](https://github.com/bidulelabs/athlete-panel/blob/v0.13.0/docs/development.md#proposal-inbox-upgrade). Existing proposals need no backfill, and older agents can still submit independent proposals.
3. Restart the web app and worker and reload open tabs. To roll back after migration, restore the matching backup and previous release together. Older versions cannot read superseded decisions.

## v0.12.2 (2026-12-13)

The [public demo](https://github.com/bidulelabs/athlete-panel/blob/v0.12.2/docs/features/public-demo.md) now links earlier workouts this week to sample Garmin recordings. Open the most recent past **Threshold intervals** workout to compare 48 minutes recorded with 60 planned. Choose **View imported activity** to see the recording. Today’s and upcoming workouts remain available to try.

This change affects only the public demo. Private installations need no configuration changes.

## v0.12.1 (2026-12-13)

Fixed a public demo outage during repeated database resets on Neon. Migrations can now refresh an existing restricted login and restore its access to recreated tables without PostgreSQL superuser privileges.

### Upgrade steps

- **Public demo operators** — If a v0.12.0 reset stopped before seeding, [deploy v0.12.1](https://github.com/bidulelabs/athlete-panel/blob/v0.12.1/docs/demo-deployment.md) with the existing role and password. A reset alone reuses the version currently serving the demo. Check **Enter Demo** after the next scheduled reset.
- **Private installations** — The generated runtime role needs no configuration changes. If you manage the login yourself, check the [role requirements](https://github.com/bidulelabs/athlete-panel/blob/v0.12.1/docs/development.md#runtime-database-access-and-existing-installations) before upgrading.

## v0.12.0 (2026-12-12)

You can now duplicate a training week, prepare up to five races with one assistant connection, and review the estimated outcome of each proposed race scenario before you save it. **Settings → App status** shows which version is running and where to find recovery help.

### Calendar and training plans

- Open a week’s summary and choose [**Duplicate week**](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/training-workspace.md#duplicating-a-week). Copies keep their weekdays and training plans. Existing workouts stay in place, and results, activity links, notes and events stay with the original week. One **Undo** removes the copies.
- Each [training plan](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/training-workspace.md#training-plan-overview-and-review) opens on the current week, or the nearest week for a future or finished plan. Plans have a consistent order, and an overlap warning names both phases and their dates.
- Enter pace as minutes and seconds per kilometre or mile, such as **5:30**. Pressing Escape or tapping outside a changed workout asks before discarding edits. Long forms keep **Save** and **Cancel** in view.
- [Log completion](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/training-workspace.md) accepts elevation gain in metres or feet. Manual climbs count in weekly totals, charts and the year recap. Linking an imported activity replaces the manual values with its measurements.
- Planned cards lose the repeated badge. Open **Sleep, HRV and elevation coverage** in week details for the full breakdown. **Recent changes** identifies the race, phase or profile you edited. Saving unchanged values leaves history and precise elevation values intact.

### Race preparation

- Add a [gear checklist](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/race-preparation.md#race-card) on **Race day**. Mark mandatory items, choose where to pack them and tick them off as you go. The list travels with the printed and downloaded race card. A connected assistant can suggest changes, and only you can tick items.
- **Add station** suggests named waypoints within 200 m of the route from your saved GPX file. Check the name and distance before saving. Waypoints stay private. [Race preparation](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/race-preparation.md)
- [Copy from another race](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/race-preparation.md#copy-from-another-race) can reuse past efforts for the finish estimate without storing the files twice. This option starts unchecked. **Undo** covers the efforts and any food plan or briefing copied with them.
- **Preparation** keeps unsaved text while you switch tabs within a race. Race selection is easier on a phone, **Nutrition** opens with hourly targets, and **Race day** offers one action for each missing setting. [Race analysis](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/race-analysis.md) explains rejected uploads and offers **Reload saved data** only when saved data may have changed.

### Assistant access and proposal review

- Choose up to five races when approving a connection. The optional [**Share race scenarios**](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/agent-training.md#race-scenarios) permission lets the assistant read scenarios and propose up to three new ones per race in a proposal. It cannot edit or delete saved scenarios. New scenarios are saved only when you apply the proposal.
- Compare each draft with the current plan, including finish time, stops, cutoff margins, carry amounts and the weather source when supplied. Athlete Panel calculates the outcomes. A changed estimate can require another review. Keep Race analysis enabled to apply drafts.
- **Agent workspace** marks waiting proposals in navigation. [Proposal review](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/agent-training.md#proposal-review-presentation) compares planned duration and running and cycling distances for each affected week. **Past proposals** shows which changes you undid.

### Activities, charts and health

- [Activities](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/activity-summary.md) opens on the last 30 days. Choose a range of 7, 30 or 90 days without moving the Calendar. Searches and sport filters stay in the page address. **Link a workout** lists matching workouts and lets you create one if none fits.
- [Garmin import](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/garmin-import.md#late-upload-check) checks the last 30 days of activities daily for late uploads. Use **Refresh date range** for older activities or health data more than seven days old. [Apple Health](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/apple-health-import.md) leads with setup until your iPhone is paired.
- The [Charts page](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/charts.md) shows weekly time in Garmin heart rate zones and descent alongside climbing. Missing or partial descent is labelled. Refresh older Garmin activities to fill gaps where the source recorded descent. The page loads fewer workouts and keeps the selected period in the address. **Health & sleep** has a simpler empty view.
- Open [**Your year**](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/year-recap.md) from Calendar in December or January for totals, a day-by-day activity map, highlights and race results.

### Settings and accessibility

- **Settings** groups athlete profile, app status and activity sources, with a setup prompt while onboarding is unfinished. [App status](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/application-version.md) in Settings and Plugins shows the web version, short commit or source fingerprint, worker and backup status, and recovery help.
- [**Sign out other devices**](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/owner-sessions.md) under **Athlete profile → Profile & zones** keeps the current browser signed in. A saved offline calendar can remain readable for up to seven days. Disconnect assistants separately.
- Pages have distinct browser titles, a **Skip to main content** link and a current-page indicator. The saved theme applies before the page appears. Light-theme text has stronger contrast, phone controls have larger tap areas, and action labels, dates, times and numbers are more consistent. [Shared interface](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/shared-ui.md)

### Local setup, security and the public demo

- [Local startup](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/development.md#local-development) builds offline Calendar assets on fresh clones, accepts compatible pnpm 11 releases with a warning and writes redacted failure details to `.runtime/local-error.log`. Custom pages follow the built-in pages. Newly scaffolded read-only client plugins default to live activation.
- The web app sends security headers directly. Containers restrict writes to application files and reduce service privileges. This release updates `fast-xml-parser` to 5.12.1, checks commit email addresses in the [publication gate](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/release-readiness.md#before-committing-or-publishing) and adds [third-party notices](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/THIRD_PARTY_NOTICES.md). The issue chooser links to questions and [private vulnerability reporting](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/SECURITY.md).
- The [public demo](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/features/public-demo.md) includes eight weeks of synthetic history, a sample race and proposal, and cycling workouts ready for ZWO export and Smart trainer control. Plugin switches are read-only in the demo. Private installations keep both cycling plugins optional. The demo limits requests, storage and sessions, restricts account changes and resets every four hours.

### Upgrade steps

1. Keep a verified backup and its matching release. **Manual Compose installations using root for backups** must [move the backup key and retained archives to the backup account](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/development.md#moving-manual-backups-to-a-non-root-service-account), set `BACKUP_UID` and `BACKUP_GID`, and verify the pre-upgrade archive with the new recovery service before migration. Managed installations already use the controller account.
2. **Custom installations** should move runtime GPX, FIT and TCX fixtures into plugin-managed storage or generate synthetic examples from source. New images and source backups exclude raw activity files and backup artifacts. If a custom Caddyfile sets overlapping response headers, [add `defer` to its header block](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/development.md#content-security-policy-and-the-optional-race-base-map).
3. Follow the [coordinated upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/development.md#coordinated-upgrades-and-plugin-activation) or [local update](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/development.md#updating-a-local-checkout). Upgrade the web app, worker and agent CLI together. The `pnpm db:migrate` step records the new plugin versions and applies Agent Bridge [`004-race-ids.sql`](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/development.md#race-ids-upgrade). It converts single-race grants, proposal contexts and pending approvals to one-race lists. Existing connections and pending proposals remain valid. For rollback to v0.11.0 after migration, restore the matching backup and release.
4. Update the assistant checkout and skills to read `raceIds` and `raceCourses`. To allow [scenario sharing and drafts](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/development.md#race-scenario-drafts-upgrade), approve the connection again with **Share race scenarios** selected. If you enabled sharing on an interim build of main, that permission now includes drafts. Revoke the connection to withdraw it. Scripts applying scenario drafts must send the review digest.
5. Restart web and worker, reload open tabs and installed apps, and open Calendar online once to refresh external links in older offline copies. **Public demo operators** can [configure the restricted database role](https://github.com/bidulelabs/athlete-panel/blob/v0.12.0/docs/demo-deployment.md) by setting `DEMO_APP_DATABASE_PASSWORD` before a reset or release, then switching the Vercel database connection after migration provisions the role.

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.12.0) · [Documentation for v0.12.0](https://github.com/bidulelabs/athlete-panel/tree/v0.12.0/docs)

## v0.11.0 (2026-12-10)

### Race preparation and season planning

- A race can now have a **Priority**: **A · Main goal**, **B · Important race** or **C · Training race**, optional and shared by as many races as you like. Choose it in **Add event** (from **Calendar** or **Races**) when the type is **Race**; the **Races** selector then adds the letter after the date. Turning a race into a goal or another kind clears its priority. A connected assistant sees the priority in its planning context and can set it on a race it proposes to create; only you change it afterwards. [Race priority](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/race-preparation.md#race-priority) · [Race priority upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/development.md#race-priority-upgrade)
- A connected assistant now plans taper and recovery around each race by its priority, as phases you review like the rest of the proposal: **A** gets one to two weeks of taper and a recovery week; **B** gets a short taper (two to seven days, longer for a long race) and a few days off or easy; **C** gets no taper and no recovery. It asks for the priority of a race that has none instead of guessing, and with several races in the dates it keeps the hardest training between a B race and the A race that follows. The application moves no phase. [Taper and recovery by race priority](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/agent-training.md#taper-and-recovery-by-race-priority)
- **Preparation** now shows other races on the way. When another race falls between today and race day, a line under the countdown names each one with its priority and date, and **Week by week** gains a **Races** column that puts each of them in its week. With no other race on the way, the page looks as before. [Race preparation](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/race-preparation.md)
- **Races** shows a **Season** block above the race selector once two or more races fall in the next year: a line naming your main goals, a strip of your phases with a mark for each race, and a card per race with its priority, the days to go and a read-only line giving the days of taper and recovery your phases leave around it (`6 days of taper · 5 days of recovery after`, or `No taper or recovery phase yet`). Choosing a card opens that race. On a phone the strip is left out and the cards stack. Nothing is stored and nothing moves a phase. [Season block](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/race-preparation.md#season-block)
- **Preparation** gains **Copy from another race**: pick another race that has a food plan or a briefing, choose the food plan (checked) and the briefing with its assumptions and open questions (unchecked), and **Copy to this race** saves it at once. The window names a food plan or briefing it would replace, and **Undo** right after the copy restores the plan as it was. Course, aid stations, pacing, start time, finish cutoff, target, effort and weather are never copied. [Copy from another race](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/race-preparation.md#copy-from-another-race)
- An assistant connected for a race can propose changes to your **nutrition settings**: products, carry capacity, preferences and the hourly amounts you take now and aim for. The approval screen has a new box, **Allow proposals to add or change nutrition settings**, shown once a race is chosen and unchecked by default; a connection approved before this cannot change nutrition until it is approved again. The review shows one row per changed field, nothing is written until you apply the proposal, and an assistant cannot remove a product. A race plan in the same proposal can use a product the proposal adds. [Nutrition proposals](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/agent-training.md#nutrition-proposals) · [Nutrition profile upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/development.md#nutrition-profile-upgrade)

### Smart trainer control

- Added the optional **Smart trainer control** personal plugin (`personal-plugins/trainer-control`, disabled by default, instant live activation from **Plugins**) to drive Bluetooth FTMS (`0x1826`) smart trainers such as the Wahoo KICKR CORE directly from Chromium browsers (Chrome, Edge, Brave, Opera) on macOS, Windows, Linux, ChromeOS, and Android. Launch saved cycling workouts from Calendar or Training plans via **Ride on trainer** or ride directly in **Quick ERG / Slope** mode on `/trainer` using an ERG-first Mode-First Split Cockpit (Zwift Cog friendly: watt-range blocks default to ERG midpoint with a saved preference pill, 1-tap **Slope · Virtual Grade** switch with `±0.5%`/`±1%` steppers and virtual resistance presets, live Power-vs-Target gauge, inline **How ERG & Slope work** guide, grounded workout profile chart, live 3-second power, cadence, passive trainer HR, `±5%` bias, load release on pause, and automatic pause/reconnect on BLE drops). Control-only: Athlete Panel never records FIT files or auto-logs completion so Garmin (ANT+) or watch recordings stay duplicate-free. [Smart trainer control](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/trainer-control.md)

### Health and charts

- **Health** no longer repeats what **Charts** draws, or shows what cannot be imported. The latest resting heart rate, HRV and sleep score at the top, the **Resting heart rate** and **Heart-rate variability** tiles and metric entries, and the **Active energy**, **Total energy**, **Respiration** and **Pulse oxygen** tiles and entries (Garmin import does not read them, so they always said `No measurement available`) are gone. The sleep score, Body Battery, steps and stress tiles stay. When **Charts** is enabled, a card opens it, where **Resting heart rate** and **Heart rate variability (HRV)** compare them with their usual range and every night is in **View values**. The plugin is now called **Health history**. [Health history](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/health-history.md)
- **Charts** ends with one line, `Sleep duration, Body Battery, steps and stress are in Health.`, and an **Open Health** button, shown only when the Health plugin is enabled. Resting heart rate and HRV stay on Charts, under their usual range. [Charts](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/charts.md)

### Upgrade steps

- Keep a verified pre-upgrade backup and its matching release artifact. Upgrade the web app, worker and agent CLI together through the normal [coordinated upgrade procedure](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/development.md#coordinated-upgrades-and-plugin-activation) (or [local update procedure](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/development.md#updating-a-local-checkout)) to record the updated plugin composition (Athlete `1.9.0`, Training `2.24.0`, Health history `1.3.0`, Charts `2.3.0`, Agent Bridge `2.16.0` and optional live-activated Smart trainer control `0.1.0`, disabled by default, with Contracts `2.31.0`), restart web and worker together, and reload open browser tabs and installed phone apps. No new SQL migration is added, and the web readiness check and worker refuse to start until `pnpm db:migrate` records the updated composition.
- Existing assistant connections keep their original scopes; re-approve a race connection with **Allow proposals to add or change nutrition settings** checked to let an assistant propose nutrition settings changes. Setting a priority on a race inside an existing grant’s dates updates its planning context digest, so the assistant reads context again before proposing. Turn **Smart trainer control** on or off directly from **Plugins** when needed. [Nutrition profile upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/development.md#nutrition-profile-upgrade) · [Race priority upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/development.md#race-priority-upgrade) · [Smart trainer control](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/features/trainer-control.md)
- Roll back only by restoring the matching pre-upgrade backup and release after saving a race priority, a grant with `allowNutritionChanges`, or a proposal containing `nutrition.update`, because earlier releases reject those fields and commands under their strict schemas. [Race priority upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/development.md#race-priority-upgrade) · [Nutrition profile upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.11.0/docs/development.md#nutrition-profile-upgrade)

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.11.0) · [Documentation for v0.11.0](https://github.com/bidulelabs/athlete-panel/tree/v0.11.0/docs)

## v0.10.0 (2026-12-08)

### Plugins and Cycling ZWO export

- Turn **Cycling ZWO export** on or off immediately from **Plugins** on the standard release image without rebuilding or restarting (disabled by default for new installations; installations upgrading from a custom ZWO-enabled build keep it enabled, and outstanding `v0.9.0` requests can be applied immediately or withdrawn). Turning it on or off updates the Calendar and Training plans inspectors, workout editor Zwift diagnostics, and Agent Bridge Zwift proposal checks together; disabling it while a Zwift-marked proposal is pending blocks review cleanly with an **Open Plugins** link. When active, the Cycling ZWO export row in **Plugins** explains where to find **Preview ride** and **Download ZWO** and links directly to a saved cycling workout (or to Calendar and Training plans). [Cycling workout export](https://github.com/bidulelabs/athlete-panel/blob/v0.10.0/docs/features/cycling-zwo-export.md) · [Plugins](https://github.com/bidulelabs/athlete-panel/blob/v0.10.0/docs/features/plugins.md)
- Pending deployment-based plugin changes on **Plugins** now explain plainly on the row what happens next (`Request saved. Waiting for the server operator to deploy it.`) while keeping **Withdraw request**.

### Operations

- Docker builds normalize read/traverse file modes under `/app` (`a+rX,go-w`) before switching to `node:node`, preventing restrictive host umasks such as `077` from breaking restricted backup/restore containers while preserving executable bits. `scripts/hosted.py` and `scripts/hosted_rehearsal.py` now verify restricted restore-container access to `/app/package.json`, release metadata and `scripts/restore.ts` before starting a backup or isolated rehearsal database. [Hosted operations](https://github.com/bidulelabs/athlete-panel/blob/v0.10.0/docs/features/hosted-operations.md)

### Upgrade steps

- Keep a verified pre-upgrade backup and its matching release artifact. Upgrade the web app, worker and agent CLI together through the normal [coordinated upgrade procedure](https://github.com/bidulelabs/athlete-panel/blob/v0.10.0/docs/development.md#coordinated-upgrades-and-plugin-activation) (or local update procedure) to record Host API `1.9.0`, Training `2.22.0`, Agent Bridge `2.14.0` and live-activated Cycling ZWO export `0.2.0`; no new SQL migration is added. Installations that ran a custom ZWO-enabled `v0.9.0` build can return to the standard release image (with `--accept-custom-changes` when switching from a local/source build back to the registry image) and keep Cycling ZWO export enabled automatically.

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.10.0) · [Documentation for v0.10.0](https://github.com/bidulelabs/athlete-panel/tree/v0.10.0/docs)

## v0.9.0 (2026-12-07)

### Race course analysis

- Race analysis cuts a course with complete elevation into sections that follow its terrain (climbs, descents and flat stretches) instead of fixed 5 km parts, naming each kind in **Section by section** and sharing the same sections with **Preparation** and the agent’s course summary. Courses without complete elevation or with track gaps keep 5 km sections, and courses uploaded before v0.9.0 keep 5 km sections until replaced. In **Section by section**, edit end distances, split a section or merge it with the next with live preview (**Save changes** and **Discard changes** replace **Save terrain** and **Use saved terrain**), or reset with **Suggested sections** or **5 km sections**. Merging keeps terrain only when both parts matched; replacing the course resets sections while reference changes keep them. [GPX race course analysis](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-analysis.md)
- The elevation profile now draws one neutral line over a neutral fill with a thin five-colour slope band underneath (the route map keeps its slope colours). Moving along the route, profile or slider updates the new **At the cursor** card with distance, altitude, slope and band name, climb and descent so far, distance and climb left to the finish, section number (**3 of 9**), and moving time with its planning range once an estimate exists; older courses recover cursor climb values automatically. A play button beside the slider animates the cursor at **Slow**, **Normal** or **Fast** (60, 30 or 10 seconds), stopping at the finish or on manual input. On desktop, drag on the elevation profile or hold Shift with arrow keys (including Home and End) on the slider to measure a stretch on the profile and route with a **Stretch** summary card. [GPX race course analysis](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-analysis.md)
- **Races** can optionally draw the course route over the **Plan IGN v2** base map (`Show the Plan IGN v2 base map`, off by default, saved per browser) and overlay **Add relief shading** once the base map is enabled. Nothing is requested while off; when enabled, the browser loads tiles from `data.geopf.fr` (IGN Licence Ouverte, no API key), showing a notice outside France/border coverage or when shading is unavailable. **Add a past effort** on the Course tab also offers **Effort source** to pick an imported running or hiking activity with a route (Apple Health, last year) instead of exporting and re-uploading a GPX file, pre-filling editable name and moving time. [GPX race course analysis](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-analysis.md) · [Content security policy and the optional race base map](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/development.md#content-security-policy-and-the-optional-race-base-map)

### Race preparation, nutrition and review

- **Preparation** now opens with a race countdown (**13 weeks to go**, days, then **Race day**), a phase-named strip of weeks to race day and a summary of this week, with **Week by week** and section effort, assumptions and open questions tucked into folds and **Open Agent workspace** moved to the header (opening the connect window and naming which race to choose). It displays lessons from the last reviewed race before it, offers **Create a plan for this race** (`Road to <race>`, starting next week) when nothing is planned, and supports short pacing section names written by you or a connected race assistant. [Race preparation](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-preparation.md) · [Post-race review](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-preparation.md#post-race-review)
- **Race card** is redesigned as one clean sheet: expected finish as the single large figure with start time, likely range and weather/effort chip, followed by the course profile with aid stations and slopes, a single route rail from breakfast to recovery (leg distance and climbing, carry chips, cutoff and margin), hourly nutrition targets with per-product lines, and a folded briefing behind **More**. Stop durations and per-leg moving times remain on **Race day**, and print and offline download share an A4 layout with a title block. [Race card](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-preparation.md#race-card)
- **Settings → Nutrition** now records optional hourly carbohydrate, fluid and sodium amounts for what you take now and what you aim for (the save button is now **Save nutrition settings**); connected race assistants read them immediately once saved, and **Settings → Nutrition** shows **Open Profile & zones** before any profile exists. **Races → Nutrition** shows those amounts and their gap under each hourly target and offers **Use what I take now** and **Use what I aim for** shortcuts in **Set targets** and **Edit targets**. [Nutrition in Settings](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-preparation.md#nutrition-in-settings) · [Nutrition in the race plan](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-preparation.md#nutrition-in-the-race-plan)
- **Races** adds an **Add a race** button (opening **Add event** on **Race**), gives each tab its own heading, shows the Preparation target at the top of **Race day**, turns empty states and notices across **Scenarios**, **Race card**, **Review**, **Nutrition** and **Race day** into direct navigation links, opens **Calendar** on the race week from **Open calendar** and **Weeks until race day**, and keeps the active **Races** and **Settings** tabs in the URL (`/races?race=<id>&tab=...`, `/settings?tab=...`). In **Review**, **Link activity** pre-selects the race day’s activity when there is only one, and **Edit result** and **Link activity** add **Use the watch times** to fill editable start and finish times in the race timezone. [Race preparation](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-preparation.md) · [Post-race review](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/race-preparation.md#post-race-review) · [Shared UI](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/shared-ui.md)

### Charts and health trends

- **Charts** is now a single page of three charts over one **Period**: **Volume and climbing** (weekly recorded running and other sports hours and climbing against the plan and phase target, with a summary sentence and selected-week readout), **Estimated training load** (7-day and 42-day average lines with filled gap, endpoint values and comparison sentence; daily loads remain in tooltips and **View values**), and **Resting heart rate** with **Heart rate variability (HRV)** (latest 7-night average headline and usual-range comparison sentence, average line, usual-range band, and last 7 nights as dots with the latest circled; earlier nights stay in tooltips and **View values**, and `7-day average` is now `7-night average`). The template list, **Sports**, **Group by**, **Training hours**, **Training by sport**, **Weekly climbing** and **Workout heart rate** views are removed. [Charts](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/charts.md)
- **Health** now draws **Sleep duration** as hourly bars with its average line, the last night outlined and missing nights shown as open circles (never zero-hour bars), beneath a comparison sentence against the period average. [Health history](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/health-history.md)

### Calendar, workouts and Zwift export

- Prescribe cycling efforts as percentages of FTP or directional ramps (watt ranges remain rider-controlled). The optional **Cycling ZWO export** personal plugin (disabled by default) adds **Preview ride** and **Download ZWO** beside **Duplicate** in Calendar and Training plans, flags incompatible fields in the editor, and marks validated agent proposals **Ready for Zwift** alongside the read-only `pnpm agent propose --check` preflight. [Cycling workout export](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/cycling-zwo-export.md) · [Zwift workout proposals](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/agent-training.md#zwift-workout-proposals)
- On desktop **Calendar**, drag and drop an imported activity onto a planned workout (or vice versa) to link them, showing refusal reasons when invalid and asking for confirmation before replacing manually logged values (**Unlink activity** and **Undo** reverse it). **Link workout** on an imported activity adds **Create a workout from this activity** in one save (prompting to set sport first when unset), **Link an activity** without a match links to import pages and **Review recent activities**, and **Linked to <workout>** in **Activities** opens that workout on Calendar. [Linking an activity by drag](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/training-workspace.md#linking-an-activity-by-drag) · [Training workspace](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/training-workspace.md) · [Activity summary](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/activity-summary.md)
- On phones, opening **Calendar** jumps straight to today’s date in your athlete timezone (online or offline) and keeps the reviewed day and workout on screen while live data refreshes. Empty calendars and weeks offer **Create a plan**, **Add workout** defaults to the sport planned most over the last eight weeks (falling back to Cycling), plan workouts and plan days link between Calendar and Training plans, and the calendar footer timezone notice links to **Settings**. Fixes: interval minute inputs keep typed decimals (`0.03` stays `0.03`); undoing a change whose prerequisite record was deleted returns a `409` conflict explanation instead of `404`; notes with thousands of nested Markdown markers fall back immediately to plain text; and Race analysis handles expired sessions and unreachable-server errors cleanly. [Calendar navigation](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/training-workspace.md#persistent-calendar-navigation-and-day-creation) · [Garmin sport planning](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/garmin-sport-planning.md) · [Training workspace](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/training-workspace.md)

### Sessions, onboarding and operations

- Private owner logins now stay signed in until you sign out or the session is revoked, refreshing the persistent cookie on workspace reads; reopening **Calendar** online refreshes its seven days of offline access. [Owner sessions](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/owner-sessions.md)
- The last step of welcome setup links directly to **Create a plan**, **Add a race** and **Set heart-rate zones** (when their plugins are enabled) and finishes setup when any link or **Settings** is opened. **Plugins → Instance status** and **Apple Health** now format dates like the rest of the app (`5 Dec 2026, 15:24`). [First-time onboarding](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/first-time-onboarding.md)
- Public demo releases now promote the staged build through the Vercel project API and verify the public domain serves that build before running visitor sign-in checks, retrying transient lookups within the two-minute window. [Demo setup guide](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/demo-deployment.md)

### Upgrade steps

- Keep a verified pre-upgrade backup and its matching release artifact. Upgrade the web app, worker and agent CLI together through the normal coordinated upgrade procedure (or local update procedure for host checkouts) to apply the Race analysis migration (`002-section-ends.sql`, which stores course section ends and moves per-section terrain from section index to section id) and record the updated plugin composition (including Athlete 1.8.0, Training 2.21.0, Health 1.2.0, Race analysis 1.21.0, Charts 2.2.0, Agent Bridge 2.13.0 and optional disabled Cycling ZWO export 0.1.0, with Contracts 2.29.0 and Host API 1.8.0), refresh runtime schema grants, restart web and worker together, and reload open browser tabs and installed phone apps (Charts 2.2.0 and Contracts 2.29.0 change the charts request format). [Coordinated upgrade procedure](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/development.md#coordinated-upgrades-and-plugin-activation) · [Local updates](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/development.md#updating-a-local-checkout)
- Sign in once on each device after upgrading to obtain persistent private login sessions; cookies issued before the upgrade stay valid until their original deadline. For the optional Plan IGN v2 base map and relief shading, the shipped `Caddyfile` adds `https://data.geopf.fr` to `Content-Security-Policy` (`img-src`) while keeping `Referrer-Policy same-origin`; managed installations receive this via the coordinated upgrade, while installations with external ingress or a custom `Caddyfile` must add that `img-src` source and keep `Referrer-Policy` at `same-origin` or stricter. Courses uploaded before v0.9.0 keep 5 km sections until replaced (re-upload the same GPX to compute terrain sections), and the Race analysis owner API `settings` now takes section ends with `sectionTerrain` keyed by section id. To add Zwift export actions, enable `personal-plugins/cycling-zwo-export` in your candidate composition and rebuild/restart. [Owner sessions](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/owner-sessions.md#upgrade-and-rollback) · [Content security policy and the optional race base map](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/development.md#content-security-policy-and-the-optional-race-base-map) · [Cycling workout export](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/cycling-zwo-export.md)
- Roll back only by restoring the matching pre-upgrade backup and release after applying migration `002-section-ends.sql` or saving race plan section names, nutrition `usualPerHour`/`goalPerHour` amounts, FTP/ramp or Zwift-marked cycling prescriptions, or open-ended private login sessions, because earlier releases cannot read those updated schemas and records. [Nutrition profile upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/development.md#nutrition-profile-upgrade) · [Owner sessions](https://github.com/bidulelabs/athlete-panel/blob/v0.9.0/docs/features/owner-sessions.md#upgrade-and-rollback)

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.9.0) · [Documentation for v0.9.0](https://github.com/bidulelabs/athlete-panel/tree/v0.9.0/docs)

## v0.8.0 (2026-12-04)

### Races and workout logging

- **Races** gains a **Review** tab after **Race card**. From race day on, **Start the review** keeps a copy of the plan as it is (expected finish and arrival at each aid station, stops, effort, weather, planned fueling) and can link the Garmin activity of the day; a race without a plan records its result only. **Edit result** records the outcome, the start and finish times, the arrival and stop at each aid station, the servings taken and your explanation; an empty field stays unknown, never 0. The tab compares the review with its plan, per aid station and at the finish, says where each value comes from, and warns when the data it compares is wrong or missing (a watch activity that disagrees with your finish, changed or disappeared, a failed Garmin import, or a course changed after the race). **Lessons for the next race** keeps what to repeat and what to change. **Connect an agent** with a race to prepare gains an unchecked **Lessons from past race reviews**: only a connection approved with it reads the lessons of the 10 most recent other races (their text, kind, race title and date). Deleting a race deletes its review, and one undo restores both. [Post-race review](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/features/race-preparation.md#post-race-review)
- Tell your assistant the workout you performed, its effort, weights and reps. The approval screen can open on the workout’s date, and one proposal captures the log for review. **Edit completion** compares actual sets and reps with the prescription. An agent can correct a skipped session with the sets you performed. The review shows both dates when a proposal moves a plan and logs a workout. Before creating an unplanned session, the agent checks for same-day matches across the whole proposal and imported recordings. [Workout log proposals](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/features/agent-training.md#workout-log-proposals)

### Public demo and operations

- An opt-in public demo (`ATHLETE_PANEL_PUBLIC_DEMO=true`) offers one-click entry to shared synthetic workouts and health history. Visitors can explore and edit workouts; the demo blocks GPS uploads, credential configuration and external agent enrollment. It updates automatically on newly published stable releases and refreshes the sample data nightly. Private installations are unaffected. Operators enabling the demo must use a dedicated Vercel project and a database-owner connection for resets of the Neon database `athlete_panel_demo`. [Public demo](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/features/public-demo.md) · [Demo setup guide](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/demo-deployment.md)
- The worker now records its heartbeat about every five seconds instead of every 30, so deployment checks that wait for a fresh worker heartbeat finish sooner. A worker is still reported as not responding after 90 seconds without one. The change applies when the worker restarts on the new version. [Operational status](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/development.md#operational-feedback-and-release-rehearsal)

### Upgrade steps

- Keep a verified pre-upgrade backup and its matching release artifact. Upgrade the web app, worker and agent CLI together through the normal coordinated upgrade procedure (or local update procedure for host checkouts) to apply the additive Agent Bridge migration (`003-requested-workout-log.sql`) and record the updated plugin composition (including Training 2.19.0, Activity Records 2.6.3, Race analysis 1.15.0 and Agent Bridge 2.11.0, with Contracts 2.24.0), refresh runtime schema grants, restart web and worker together, and reload open browser tabs and installed phone apps. [Coordinated upgrade procedure](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/development.md#coordinated-upgrades-and-plugin-activation) · [Local updates](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/development.md#updating-a-local-checkout) · [Workout logging upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/development.md#workout-logging-upgrade)
- Existing assistant connections keep their original scopes, and existing weight-only proposals stay reviewable. Reconnect an assistant to enable full workout logging for performed dates, or reapprove a race connection with **Lessons from past race reviews** checked to share past race lessons. [Workout logging upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/development.md#workout-logging-upgrade) · [Race lessons upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/development.md#race-lessons-upgrade)
- Roll back only by restoring the matching pre-upgrade backup and release after applying the Agent Bridge migration or saving race reviews, race-lesson grants, or workout-log grants and proposals, because earlier releases cannot read those updated records or a change history holding a review. [Race review upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/development.md#race-review-upgrade) · [Race lessons upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/development.md#race-lessons-upgrade) · [Workout logging upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.8.0/docs/development.md#workout-logging-upgrade)

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.8.0) · [Documentation for v0.8.0](https://github.com/bidulelabs/athlete-panel/tree/v0.8.0/docs)

## v0.7.0 (2026-12-02)

### Calendar, workouts and activities

- Athlete Panel can be installed on your phone. Open the installed app once online while signed in and it quietly saves the previous two weeks, this week and the next two with their full workouts. When the connection drops, the same calendar and workout details stay available with a **You’re offline** banner. Open **Offline details** to check the saved dates or remove the copy. An open Calendar editor keeps your draft through a connection loss so you can save after reconnecting. A gateway login challenge preserves the saved weeks until their original expiry. If saving stalls, Calendar shows a notice and retries on its next online refresh. [Offline calendar](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/features/offline-calendar.md)
- The calendar loads workouts for the dates you open, so older workouts no longer increase the size of every week and you can browse while an import or edit is running. An empty week shows first-workout setup only when you have no workouts on any date. Training plans still open with every session, and returning from Training plans while a workout move finishes shows its saved date. [Calendar date ranges](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/features/training-workspace.md#calendar-date-ranges)
- Record total weight and equipment per exercise in **Edit completion**, including on linked workouts. You can also reconnect an agent, enable strength logs for the performed dates, and review its proposed weights together. [Strength log proposals](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/features/agent-training.md#strength-log-proposals)
- Correct an Apple Health or Garmin activity’s sport from Activities or Calendar. A hike recorded on a ski tour can count under **Winter sports → Ski touring** and retain its measurements, route and source type across syncs. To follow the provider’s sport again, choose **Use imported sport** or save its exact resolved group and subgroup. Existing recordings are immediately editable. [Activity sport corrections](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/features/activity-summary.md#correct-an-activitys-sport)
- In Calendar and Training plans, **View imported activity** and **Unlink activity** now sit directly under **Garmin linked** or **Apple Health linked**. The unlink confirmation warns when recorded exercise weights will be cleared. Confirming clears the workout log, keeps the recording and makes **Link activity** available again. Calendar now shows **Course analysis** only when you open a race event.

### Training assistants and plugins

- New agent connections start with **Last 1 year** of history, **Next 12 weeks** for proposals and **1 week** of access after approval. The history and proposal dates stay fixed for that connection. The expiry menu also offers **1 month (30 days)** alongside 1, 4 and 24 hours. [Agent access](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/features/agent-training.md)
- Connecting a training assistant now ends with a permission receipt showing its name, approved history and proposal dates, and expiry in your profile’s time zone. While access is active, reopen the original approval link from your AI conversation or terminal. After the ten-minute pairing window, the receipt explains how to check whether the command saved the credential. **View connected agents** opens access management. [Permission receipt](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/features/agent-training.md#permission-receipt)
- Agent workspace shows every active connection. The Proposals tab shows how many proposals await review and loads them 50 at a time. **Inactive connections** and **Past proposals** also show their counts and let you load older entries. [Agent workspace](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/features/agent-training.md#focused-agent-workspace)
- Turn **Printable week** on or off immediately in **Plugins**. Other tabs in the same browser pick up the change. On another device, the page and menu update when you return to the app. Other plugin rows show what is running and what you have requested for deployment. [Plugin activation](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/development.md#printable-training-week-example)

### Security and dependencies

- The web app now uses Next.js 16.4.6, which includes fixes for seven moderate advisories affecting the 16.4.3 version shipped in Athlete Panel v0.6.0. [Upstream advisories](https://github.com/vercel/next.js/security/advisories)
- The release image now excludes pnpm’s native build tools and their vulnerable `tar` library from the runtime stage.

### Upgrade steps

- Keep a verified pre-upgrade backup and its matching release artifact. Upgrade the web app, worker and agent CLI together through the normal coordinated upgrade procedure (or local update procedure for host checkouts) to record the updated plugin composition (including Training 2.17.0, Activity Records 2.6.2, Calendar 2.7.0, Garmin 2.6.0, Apple Health 1.4.0, Agent Bridge 2.9.1 and Printable training week 1.1.0), restart web and worker together, and reload open browser tabs and installed phone apps. No new SQL migration is added. Your previous Printable week setting carries forward, and outstanding plugin requests remain available for review in **Plugins**. [Coordinated upgrade procedure](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/development.md#coordinated-upgrades-and-plugin-activation) · [Local updates](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/development.md#updating-a-local-checkout) · [Plugin activation](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/development.md#printable-training-week-example)
- To let an assistant propose recorded strength loads, reconnect the agent and explicitly enable strength logs for the performed dates. [Recorded strength loads upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/development.md#recorded-strength-loads-upgrade)
- Roll back only by restoring the matching pre-upgrade backup and release after saving activity sport corrections, recorded exercise weights or equipment, or strength-log grants and proposals, because earlier releases cannot read those updated records. [Activity sport corrections](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/features/activity-summary.md#correct-an-activitys-sport) · [Recorded strength loads upgrade](https://github.com/bidulelabs/athlete-panel/blob/v0.7.0/docs/development.md#recorded-strength-loads-upgrade)

[Release and downloads](https://github.com/bidulelabs/athlete-panel/releases/tag/v0.7.0) · [Documentation for v0.7.0](https://github.com/bidulelabs/athlete-panel/tree/v0.7.0/docs)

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
