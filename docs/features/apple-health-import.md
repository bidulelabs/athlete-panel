# Feature: Apple Health workout import

## Purpose and scope

Bring Apple Watch workouts into the same private calendar, activity history and weekly totals as Garmin rides. Sync for Health sends workout summaries, optional GPS routes and heart-rate readings to the athlete’s own instance. Issue #157 tracks daily health metrics and TCX export as follow-ups. [Issue #157](https://github.com/bidulelabs/athlete-panel/issues/157)

## Intended behavior

For [elapsed benchmarks](workout-benchmarks.md), use the interval between valid workout start and end instants, including pauses. Keep the separately reported workout duration for activity history.

The owner approved implementation of the issue plan on 2026-11-27. The plan starts counting workouts on arrival, returns linked sessions to planned when Apple deletes their recordings, and accepts historical GPS uploads within the configured limits.

### Connect the iPhone

1. In welcome setup or **Settings → Activity sources**, choose **Set up** beside Apple Health, then **Continue**. Set the instance’s `APP_ORIGIN` to an HTTPS address the iPhone can reach. A localhost or loopback address on the phone points back to the phone itself. Select **Create upload token** and copy the URL and token. Return to **Settings → Activity sources** and choose **Continue** for unfinished setup or **Manage → Connection settings** after creating the token.
2. Install Sync for Health on an iPhone with iOS 26 or later. Enter the URL and token in the app’s settings, enable **Workouts**, and run **Test connection**. Athlete Panel displays the connection test and last workout upload separately. [Sync for Health](https://apps.apple.com/app/sync-for-health/id6819742018)
3. Run **Sync now** with GPS workout routes off for the initial history upload. Enable GPS workout routes afterward to import routes for new workouts. The iPhone schedules background delivery and can retry after it unlocks.

Before an iPhone is paired, the **Apple Health** page shows **Not connected**, the three steps and **Create upload token**. It hides **Refresh status** and **Recording sources** until they have something to show. Once paired, the connection status comes first and **Set up the iPhone** (steps, **Rotate upload token**, **Disconnect**) sits in a closed fold. A new token stays visible until you leave the page.

The phone can resume from its last acknowledged batch. Use **Sync now** to retry, or **Resend the whole history** to recover earlier workouts or add older routes. If a GPS history upload exceeds 64 MiB, turn GPS routes off and resend. The received date range describes the workouts that arrived. **Rotate upload token** asks for confirmation because the old token will stop working. Enter the replacement in Sync for Health to resume uploads. **Disconnect** revokes the token after confirmation and keeps imported history. Canceling either prompt leaves the current token valid.

Each Copy button lines up with its field. Creating or rotating a token moves keyboard focus to **Copy token**. Copy feedback appears below the field. If clipboard access fails, the field is focused and its full value is selected for manual copying.

### Review and link workouts

To correct a workout recorded in a different sport, open it in **Activities** or **Calendar** and choose **Edit sport**. History resends refresh the watch’s facts and preserve the owner’s choice. A source excluded and later restored retains the correction on that recording. Running and cycling zone charts use the displayed sport’s thresholds when retained readings are available. [Correct an activity’s sport](activity-summary.md#correct-an-activitys-sport)

Activities record their source, sport, date, duration, distance, recorded ascent and available average and peak heart rate. Workout timezone metadata supplies the local date when present. The profile timezone supplies an inferred date otherwise. Missing facts stay unavailable and measured zero stays visible.

For the same workout start time, a summary-only resend keeps the saved calendar day and GPX route. Changing the profile timezone therefore preserves earlier inferred days. If the watch later supplies timezone metadata, its local date takes precedence.

Workouts arrive immediately. At the end of each upload, a new Apple recording links automatically when exactly one scheduled workout matches its local day and sport, and that workout has exactly one compatible unlinked recording across Apple Health and Garmin. A 26-minute strength recording can complete a 30-minute strength plan. The plan keeps its prescription, the completion uses the recorded measurements, and the pair counts once. For a manually logged session, matching uses its performed date and keeps its status, notes and effort. [Shared matching rules](training-workspace.md#calendar-state-clarity-and-automatic-garmin-linking)

The phone sends history in batches. Each match uses the recordings received so far. A later recording keeps its own identity and leaves an established link in place, except for an automatic link to a [Strava copy](#strava-copies). If several sessions fit, or the upload rejected a workout, use **Link a workout** to choose. Previously imported activities also use this picker. A history resend respects an **Unlink** or **Undo**. Individual automatic links appear in **Training plans → Recent changes**. [Decision on Apple Health matching](../decisions/026-apple-health-automatic-linking.md)

Under **Recording sources**, which appears once the phone has sent workouts, exclude a source to remove its Apple Health copies from the calendar and totals. Including it again lets the phone restore prior workouts on a history resend.

Apple deletions and source exclusions return sessions linked directly to the Apple recording to planned. For a watch recording [combined with Trainer](activity-summary.md#trainer-and-watch-recordings), the Trainer link and completion remain and the watch's measurements are removed. Restoring an excluded cycling recording restores its contribution. When the Apple Health page refreshes its status, Calendar, Activities and Training plans reflect those changes on the next visit. Open **Training plans → Recent changes → View details** to read the previous completion status, notes, reason and perceived effort. Compatible corrections preserve the link and annotations. Calendar’s weekly recorded sessions label workouts with their recording provider.

Tennis, rowing, HIIT, multisport, Pilates, elliptical and other recognized workout types can match planned sessions in the corresponding sport or subgroup. A rowing workout marked indoor on the phone matches indoor rowing. The upgrade classifies previously imported rowing as Rowing because those records did not retain the indoor flag. Resending history restores that distinction.

**Unresolved workout issues** keeps corrections and route problems visible across uploads. A sport change that conflicts with a link identifies the planned session to unlink before resending. A missing or invalid route can be corrected by resending a valid route. Source exclusion or deletion clears the affected issues. **Issues in last batch** also reports malformed rows whose workout ID could not be read.

A deletion takes effect even if the workout arrives later in a history resend. The receiver keeps a fingerprint of every supplied HealthKit deletion ID, including unknown sample types. These fingerprints have no expiry and survive disconnecting and pairing again. This lets the owner resend all history without restoring deleted workouts or readings. Deletion notices for other sample types leave the workout receipt intact.

**Download GPX** appears in activity details when a route is available. It preserves coordinates, timestamps and available point elevations for use in Race Analysis. The activity detail labels smoothed climbing as an estimate. Weekly elevation totals use the watch’s recorded ascent.

### Strava copies

When a recording app and Strava both save a session to Apple Health, keep both included under **Recording sources**. Athlete Panel counts the other app’s recording once and keeps separate Strava workouts. No iPhone permission change is needed. To check older imports after upgrading, run **Resend the whole history** in Sync for Health. Re-include any excluded source first. The upload receipt counts accepted changes to both records. Calendar, Activities, weekly totals and shared history count the visible sessions.

The owner requested this preference for every recording app. Apple Health identifies the writer of each record. Athlete Panel treats the single matching named source other than Strava as the original, regardless of upload order. Only the exact label **Strava** qualifies as the copy, ignoring case and surrounding spaces. Missing or unknown labels cannot establish an original. Two non-Strava recordings remain separate, as do multiple possible matches for either recording. This rule only compares workouts received through Apple Health.

The [matching limits](../../plugins/apple-health/workout-copies.ts) are implementation choices for review. Each recording must have just one match on the other side, considering both rules below together. They must share a local day, Apple workout type, resolved sport and subgroup. Both durations must be positive. Starts must be within 30 seconds and 5% of the shorter duration. All percentage limits use the smaller measurement.

- **Similar timers.** Durations must agree within 60 seconds and 2%. When both elapsed times are known they must agree within 60 seconds. Positive distances must agree within 2%. A known zero conflicts with a positive distance. If either distance is missing or both are zero, both start and duration must agree within two seconds.
- **Different pause handling.** A watch can report 42 minutes of activity during a 45-minute run while Strava counts all 45 minutes. This rule requires two positive distances within 1% and both elapsed times. Either the elapsed times or the amounts of time off the timer (elapsed time minus duration) must agree within 60 seconds. This also covers writers that shorten the end time to match the timer. The duration difference cannot exceed 30 minutes or 50% of the shorter duration. The retained app supplies all measurements.

The importer checks before linking new sessions to plans. If Strava came first, an automatic link can move to a compatible, unclaimed recording from another app with the log, notes and effort intact. The original measurements replace Strava's. A manually linked, sport-corrected or otherwise reviewed Strava recording stays visible. Conflicting links also stay in place. An explicit unlink is respected when a copy is replaced.

Open **Training plans → Recent changes**. Use **Older** to find matches beyond the first 50, then choose **Undo** on the entry naming the retained source to keep the two sessions separate. The usual revision checks apply. The restoration is final and survives a resend. Its history entry shows **Undo unavailable** so a second Undo cannot hide a Strava workout after the other app withdraws its recording. If a correction, another candidate, deletion or source exclusion breaks a match, a still-included Strava recording returns under its own ID with its saved route and readings. The ordinary rules for a deleted or excluded linked recording still apply. No changes are sent to either app. [Decision and limits](../decisions/074-apple-workout-copies.md)

### Heart-rate zones

Enable **Heart** and **Workouts** in Sync for Health. A paired iPhone already sending Heart data starts importing readings after the upgrade. To add charts to older workouts, set your running and cycling thresholds under **Settings → Profile & zones**, grant the iPhone app full history access, then run **Resend the whole history** once. Turn off **GPS workout routes** and retry if a backfill exceeds the upload limit.

The importer matches a reading when exactly one included workout with the same recording-source label fully contains it. Other sports also count when checking for ambiguity. Samples and workout summaries can arrive in either order. The worker expires unmatched readings 48 hours after their most recent receipt. A history resend gives a pending reading a fresh opportunity to match, including when the workout arrives in that same batch. The plugin retains matches for runs and rides. Workout deletion removes retained readings, and excluding a source also clears its unmatched readings. The phone’s HealthKit deletions block retries of deleted samples. A successful heart-only retry clears the upload error and preserves the last workout receipt and its date range.

Correcting an Apple run to Hiking hides its zone chart. Restoring Running shows the chart again when usable readings were retained. A workout Apple recorded as Hiking has no matched readings for a zone chart when the athlete changes it to Running in Athlete Panel.

Open a run or ride in Calendar or Activities to see time in your current zones. The chart assigns the interval to the earlier reading, up to a 30-second gap. Upper bounds are inclusive. Identical readings at the same timestamp count once, and conflicting readings interrupt coverage on both sides. Only intervals between qualifying readings contribute. The chart shows the share of covered time and how much of the workout’s elapsed time was covered. For usable readings with empty thresholds, the popup names the missing zones and links to the profile when the Athlete plugin is enabled. [Activity details](activity-summary.md#activity-details)

Readings stay in Apple Health’s private tables. The owner popup receives zone totals, BPM bounds and elapsed time. Within the grant dates, agents receive normal activity facts and the stable Athlete Panel activity ID in both planning and historical reads. The recording-source name and original HealthKit UUID stay with the owner and importer. New planning snapshots use the same projection. Upload logs report counts of received, matched, staged and skipped readings and matches recovered from earlier batches.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| Connect, retry or rotate a token | The connection test stays distinct from data arrival, retries are safe, and old credentials are rejected | [Import integration tests](../../tests/integration/apple-health.test.ts) |
| Import mixed workouts and exclude a duplicate source | Dates, source labels and weekly totals reflect the visible records. Resend restores stable IDs | [Import integration tests](../../tests/integration/apple-health.test.ts) |
| A morning run from Watchletic, Apple Watch or another app comes through Strava too. An evening run exists only in Strava | Either arrival order gives two sessions with the original morning measurements. Undo restores the third entry even on resend | [Import tests](../../tests/integration/apple-health.test.ts) · [Browser tests](../../tests/e2e/apple-health.spec.ts) |
| An indoor run and its Strava copy start together with nearly identical distances but different timers | A history resend counts the original once with its own duration and heart rate. A separate Strava workout remains in the weekly count. A competing match under either rule prevents hiding the copy | [Matching tests](../../tests/unit/apple-workout-copies.test.ts) · [History resend](../../tests/integration/apple-health.test.ts) |
| Two different apps match Strava, measurements conflict or the original is removed | Leave uncertain workouts visible. Restore retained copies unless the owner excluded them or the phone deleted them | [Matching limits](../../tests/unit/apple-workout-copies.test.ts) · [Import tests](../../tests/integration/apple-health.test.ts) |
| Import a new strength recording for a scheduled session | A unique same-day pair links once. Competing workouts or recordings leave the choice to the owner. Undo and Unlink survive a resend | [Import integration tests](../../tests/integration/apple-health.test.ts) |
| Link, correct or delete a workout | The link counts once, corrections preserve owner annotations, and deletion restores the plan with an audited change | [Import integration tests](../../tests/integration/apple-health.test.ts) |
| Import optional GPS | Summary-only workouts remain visible. Valid routes round-trip through Race Analysis with elevation and time | [Wire and route tests](../../tests/unit/apple-health.test.ts) |
| Backfill a large GPS history batch | JSON and gzip uploads are accepted up to 64 MiB. Requests that exceed the limit before or after decompression receive HTTP 413 | [Upload size tests](../../tests/unit/apple-health.test.ts) |
| Pair and view a workout from the browser | Setup, source labels, source exclusion and GPX download work on desktop and phone in both themes | [Browser tests](../../tests/e2e/apple-health.spec.ts) |
| Heart data arrives before the workout or on a history resend | A later workout window restores matches based on source and elapsed time. Retries keep the same activity and sample identities | [Import integration tests](../../tests/integration/apple-health.test.ts) |
| Readings overlap two workouts, age out or come from an excluded source | Only a unique eligible match contributes to the chart. The worker sweeps expired unmatched readings, and exclusions clear both matched and staged readings | [Import integration tests](../../tests/integration/apple-health.test.ts) |
| Open an Apple run or ride with partial heart-rate coverage | Both popups show the athlete’s current sport zones and elapsed-time coverage. The owner can open the profile to set missing thresholds | [Chart calculation](../../tests/unit/apple-health.test.ts) and [browser tests](../../tests/e2e/apple-health.spec.ts) |

## Observed implementation

The Apple Health plugin owns connection state, accepted workout windows, private heart-rate readings and the optional chart in Calendar and Activities. Its importer supplies its provider and recording-source field to Activity Records, which owns normalized records and private GPX files. Training supplies the linked completion update and audit. Synthetic verification follows Sync for Health v1. The release check needs a consenting Apple Watch and iPhone to confirm matching source labels. [Apple Health plugin](../../plugins/apple-health) · [Activity Records](../../plugins/activity-records) · [Execution record](../plans/apple-health-workout-import.md)

## Contracts and rollout

Strava copy detection and older history pages ship with Training 2.66 and contracts 2.91. The [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) refreshes the installed plugin composition. For a [source upgrade](../development.md#updating-a-local-checkout), rebuild and run `pnpm db:migrate` to refresh that composition and runtime permissions before restarting web, worker and any plugin manager together. Reload open tabs, then resend earlier workouts if needed. This change adds no SQL migration.

The batch send timestamp (`inviato`) may be up to 24 hours ahead of server time. A later timestamp rejects the whole batch with HTTP 400 before saving any entries. Correct the iPhone date and time, check the server clock, then resend. A correctly dated resend can also recover a workout whose earlier upload recorded an implausibly future send time. Older workouts and delayed delivery remain eligible. For accepted batches, the receiver continues to ignore older copies of the same workout.

`POST /api/apple-health/workouts` accepts a bearer-authenticated JSON or gzip upload with a 64 MiB limit on wire and decoded data. The limit of 5,100 combined workout, sample and deletion entries allows for the phone’s page overflow. The importer validates the timestamp, source, UUID and positive BPM in `count/min` of each heart-rate sample and skips malformed samples. If a custom reverse proxy enforces a request body limit, allow 64 MiB on this endpoint. The response acknowledges a batch after the database transaction commits. Format errors leave the batch retryable. Rejected workout rows have bounded, sanitized reasons. The endpoint acknowledges diagnostic envelopes and discards their contents. [Upstream protocol](https://github.com/vcnngr/sync-for-health/blob/main/docs/PROTOCOL.md) · [Decision 025](../decisions/025-apple-health-workout-ingestion.md)

Install the matched web and worker builds, apply the Activity Records and Apple Health migrations, refresh runtime schema grants and reload open tabs. The migrations update recognized sports in place, preserving activity IDs and GPS routes. Calendar requires Activity Records 2.3.0 or a compatible later 2.x release for its activity details. Apple Health 1.3.0 contributes the chart through host API 1.5 and requires Activity Records 2.4 and Training 2.13 or compatible later 2.x releases. Disabling the plugin keeps imported activity details and GPX available. Keep the pre-upgrade backup and its matching release artifact for rollback. [Coordinated upgrade procedure](../development.md#coordinated-upgrades-and-plugin-activation)
