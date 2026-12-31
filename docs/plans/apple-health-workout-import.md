# Apple Health workout import execution

## Authority and scope

The owner authorized implementation of [issue #157](https://github.com/bidulelabs/athlete-panel/issues/157) on 2026-11-27. The approved plan uses immediate import, owner source exclusions, a return to planned after a linked deletion, and bounded GPS backfill with the published iPhone app. The accepted behavior is specified in [Apple Health workout import](../features/apple-health-import.md).

## Implementation

The bundled Apple Health plugin receives authenticated Sync for Health batches and exposes pairing, source settings and status. Shared activity and completion contracts support Apple records. Additive migrations retain the existing activity identities and store GPX files on the private instance.

## Verification

The production build and all 347 PostgreSQL integration tests passed with Node 22. Four Chromium scenarios passed across desktop and mobile in light and dark themes. They covered pairing, a synthetic phone upload, calendar details, GPX download and source exclusion.

Formatting, lint, generated-file, dependency-boundary, type and documentation checks passed. The standard `pnpm check` reached the existing Markdown recursion test’s 20-second timeout. All 841 unit tests passed with `pnpm test:unit --testTimeout=45000`.

The migration rehearsal applied the pre-Apple revision to a disposable database, seeded synthetic activity and health records, and applied the new migrations. The activity and daily health records matched their pre-upgrade fingerprint.

A real iPhone and Apple Watch run through the intended HTTPS deployment still needs verification.

## Activity source setup

The owner approved source selection during first sign-in and from Settings on 2026-11-27. The welcome step reuses the provider setup contributions. A saved Garmin key or Apple Health token makes that provider available in the sidebar after an upgrade. Explicit choices use the existing settings table. [Onboarding behavior](../features/first-time-onboarding.md)

A disposable upgrade from main at `ddb6680` preserved the Garmin credential, saved import cursor, job and activity and health records. The upgraded account opened its workspace with the Garmin shortcut. Adding Apple Health preserved the same Garmin data and checkpoint.

The production build, formatting, lint, generated-file, boundary, type and documentation checks passed. All 349 integration tests and all 841 unit tests passed. The unit run used a 45-second timeout. The 24 onboarding and Apple Health browser scenarios passed across desktop and mobile in both themes after rerunning the mobile sidebar check with the welcome dialog closed. Pairing used synthetic phone requests.

## UI alignment review

A Chromium review reproduced offset Copy buttons, a shrinking URL field when copy feedback appeared, inconsistent provider action positions, and Continue sitting below the pairing form on narrow screens. The activity details also showed a saving spinner before a workout was chosen.

Compared the built app before and after the fixes with the same synthetic fixtures at 1440 × 900, 390 × 700 and 320 × 620. The fields and Copy buttons shared the same top and bottom edges. Copy feedback kept the field width and button position stable. The 320-pixel setup kept Continue in view. Keyboard focus moved to the setup heading and the new token’s Copy button. Denied clipboard access selected the complete URL. The activity-link check confirmed the idle button state, Apple-specific wording and linked workout metrics.

The production build, formatting, lint, generated-file, boundary, strict type and documentation checks passed. All 13 focused onboarding and Apple Health integration tests and 24 desktop and mobile browser cases passed. Both themes and the 320-pixel pairing controls were exercised with synthetic data.

## PR review fixes

The importer records fingerprints for early deletions and keeps unresolved issues with their workout across batches. Pairing requires an HTTPS address the iPhone can reach. Recent changes shows previous completion annotations for both deletions and source exclusions. The week summary identifies each recording provider, and Settings keyboard navigation follows the Activity sources tab.

A PostgreSQL 17 upgrade rehearsal started from main with synthetic Garmin configuration, a sync cursor, activities, health records and planned workouts. The previous PR revision then imported Multisport, Pilates, elliptical and an unknown workout type with routes. After the two new migrations, the restricted runtime role verified the Garmin data, stable Apple activity IDs and GPX downloads. The three recognized sports became matchable and the unknown sport kept its original identity. A separate upgrade cleared the false workout receipt for an instance that had received only an unrelated deletion.

All 28 focused desktop and mobile Chromium scenarios passed. They covered pairing with synthetic phone requests, workout source labels, persistent correction warnings, previous completion annotations, source exclusion and keyboard navigation.

## Larger GPS history uploads

The Apple Health upload accepts 64 MiB on the wire and after decompression. The initial verification used the standalone build from the upload-limit checkout before it incorporated the PR review fixes. It returned HTTP 204 for a 62,745,879-byte synthetic request and saved 66 workouts and 66 GPX routes in a disposable PostgreSQL database. Six Apple Health unit tests and three Apple Health integration tests passed, including the 64 MiB boundary for JSON and gzip and rejection above the limit.

All 843 unit tests passed on Node 22 with a 45-second timeout and a child process reaper for the test environment. Formatting, lint, generated-file, dependency-boundary, type and documentation checks passed.

The limit is part of the web build. Deploy the updated build to retry the iPhone upload with routes enabled. Rollback uses the previous compatible web build.

## Rebase onto main

The three Apple Health commits were rebased onto `main` at `0a09ac1`. Race analysis uses the shared GPS distance helper in its moving-time calculations. The contracts and plugin registry were regenerated for the combined versions.

The production build and `pnpm check` passed, including all 994 unit tests. All 87 focused integration tests passed against disposable PostgreSQL 17 storage. They covered Apple Health, onboarding, race analysis, race scenarios, agent race proposals and response contracts.

## Apple Watch heart-rate zones

For missing individual readings in v0.22.0, see the [pipeline investigation, private operator checks and recovery options](apple-heart-rate-investigation.md).

Apple Health 1.2.0 accepts timestamped Heart data through the existing workout endpoint. The migration adds private workout windows and readings. The importer reconciles both arrival orders, uses HealthKit deletion fingerprints and clears readings for excluded sources. The worker sweeps expired unmatched readings in batches. The Calendar and Activities popups request totals using the current sport thresholds.

The production web and worker builds and `pnpm check` passed. All 997 unit tests and 378 PostgreSQL integration tests passed. The import suite covered a combined 5,100-entry upload, sample replay and deletion, overlapping workouts, expiry, source exclusion and both agent read paths.

All 24 focused Chromium cases passed against the built app with a restricted runtime role. Desktop and 320px phone checks covered both themes, both activity popups, the link to profile zones, retry after a failed chart request, and rejection of a phone upload token on the owner-only chart operation.

A disposable upgrade from Apple Health 1.1.0 preserved the pairing and activity identity. After migration and grant refresh, the restricted runtime role matched a Heart upload when the workout arrived again. A release check with a consenting Apple Watch and iPhone still needs to confirm that the workout and heart-rate samples carry matching source labels.

## Automatic cross-source heart rate

Following the [v0.22 investigation](apple-heart-rate-investigation.md), the owner requested strict automatic matching and historical recovery. The [matching rules](../features/apple-health-import.md#heart-rate-from-another-source) let an athlete assess the steady portion of a test even when the workout and heart rate have different writers. The [decision](../decisions/076-apple-heart-rate-matching.md) records limits and alternatives.

The synthetic treadmill case excludes a 15-minute warm-up and verifies 1,800 seconds in each half, means of 140 and 146 bpm and a 4.2857% increase. The [integration tests](../../tests/integration/apple-health.test.ts) exercise both arrival orders, changed evidence, grants, retained staging and expired history on disposable PostgreSQL. The existing [browser journey](../../tests/e2e/apple-health.spec.ts) checks automatic availability in the activity popup across both themes and on a 320-pixel phone. No production data or live device is required.

The web and worker build passed. All 120 focused Apple Health and agent access integration checks passed on PostgreSQL 17, including recovery without a resend, two registered writers with identical values, a late exact reading, expiry and restoration after source exclusion. All 12 desktop and mobile Chromium cases passed in both themes without retries. The checks used synthetic data. Live phone uploads and private deployment remain unverified.

The review regression extends a workout by four seconds after 49 hours. The importer keeps all 451 still-valid readings associated without renewing their receipt times. The integration suite passed all 1,555 cases with PostgreSQL 17 tools.

## Import retry and history refresh fixes

Apple Health status now exposes the Activity Records history revision. When a status refresh picks up a deletion, sidebar navigation shows the updated activities and linked plans. A resent unmatched reading gets another 48 hours to find its workout. A successful heart-only retry clears the upload error while preserving the workout receipt. Calendar 2.3.0 declares the Activity Records 2.3.0 client dependency used by its detail view.

A PostgreSQL 17 upgrade rehearsal started at `2b3ca29` with four synthetic Apple workouts and GPX routes. Using the restricted runtime role after migration, tennis, rowing and HIIT matched their catalog sports, the unknown sport stayed unresolved, and all four activity IDs and route files survived. Replaying the batch with the original upload token saved zero duplicate workouts.

The production web and worker builds and `pnpm check` passed, including 1,003 unit tests. All 381 integration tests passed on PostgreSQL 17. They cover a resend before and alongside the workout, sweeping an expired reading that was never resent, a heart-only retry after a rejected batch, and upgrading existing activity records.

Across seven Chromium suites, 68 desktop and phone cases passed. Two viewport-specific cases ran only on their intended device. Both viewport sizes verified that a deletion-only upload removed the activity during sidebar navigation and preserved the former completion annotations in Recent changes. The suites also covered both themes, activity detail, sport planning and workout logging.

## Agent privacy and upload corrections

Planning reads, saved proposal snapshots and historical activity pages now use the panel activity ID for Apple workouts. The owner retains the watch source name and the importer retains the original HealthKit ID. A historical review started before the change can restart with its existing grant. The receiver accepts a corrected send time after a bad phone clock and preserves the full planned workout title when reporting a sport conflict.

A PostgreSQL 17 upgrade rehearsal started at `2b3ca29` with two routed workouts, one future-dated upload, an agent grant, a saved planning read and a pending proposal. After applying migrations and refreshing grants, the restricted application role used the original phone token and agent grant. Both activity IDs and GPX files survived. The pending proposal still passed review, a new proposal required a fresh planning read, and the first correctly dated resend fixed the duration. A replay added zero duplicates. A historical review token issued by the earlier build returned `history_changed` after the upgrade. The original grant opened a new review and read the same panel IDs on subsequent requests.

`pnpm check` passed with 1,009 unit tests. All 386 PostgreSQL integration tests passed. They cover clock skew, a title containing an emoji at the former truncation point, retained routes and local dates, old and new grants, private snapshot contents and restarting a historical review after the identifier change.

Across nine Chromium suites, 84 cases passed on desktop and phone layouts in both themes. Two device-specific cases ran only on their intended viewport. Separate production builds exercised Apple Health enabled and disabled. With Apple Health disabled, the 1440-pixel desktop and 320-pixel phone both opened a previously imported workout in Calendar and Activities, downloaded its GPX and made zero chart requests. All uploads used synthetic fixtures.

## Apple chart ownership and shared import dates

Apple Health supplies the chart through the activity-detail contribution used by Calendar and Activities. Activity Records provides the zone bars, provider-filtered lookups and saved route downloads. Apple Health and Garmin both use Training’s date formatter and retain their own rules for choosing the timezone. Cross-provider tests cover New Year in Los Angeles and the switch to summer time in Paris.

A PostgreSQL 17 rehearsal upgraded the synthetic database from `c7b3d02` and refreshed its restricted runtime grants. All 31 migration names, checksums and application times matched before and after. Both saved Apple workouts, their IDs and their GPX files also matched.

The production web and worker builds passed with Apple Health enabled and disabled. `pnpm check` passed with 1,011 unit tests. All 386 PostgreSQL integration tests passed. The restricted application role downloaded both saved routes and returned the same workouts from the earlier Apple-specific lookup functions and the new provider-filtered functions.

Across six Chromium suites, 66 desktop and phone cases passed in the enabled build. Two viewport-specific cases ran only on their intended device. The runs covered both themes, both chart entry points, retry, returning to profile zones, Garmin's recorded zones, and a swim that made zero Apple chart requests. In the disabled build, a 1440-pixel desktop and 320-pixel phone both opened the retained Apple run in Calendar and Activities and downloaded its GPX. Neither screen requested a chart.

## Automatic workout linking

On 2026-11-30 the owner requested automatic Apple Health linking for a unique same-day workout. The Apple importer now submits newly inserted recordings to Training after the complete upload is saved. Training checks both providers for competing recordings, writes an undoable link, and displays the recording provider in Recent changes. [Matching decision](../decisions/026-apple-health-automatic-linking.md)

`pnpm check` passed with 1,011 unit tests. All 393 PostgreSQL 17 integration tests passed. A synthetic 26-minute strength workout completed a 30-minute prescription on the watch’s local day. Tests also covered ambiguity on both sides, an earlier Garmin recording, competing Apple batches, rejected workouts, corrections, retractions, and resends after Unlink and Undo.

The production web and worker builds passed on retry after Next.js displayed a security advisory for the pinned 16.4.3 release. Against the built app and a restricted database role, 33 Chromium cases passed across Apple Health, Calendar, Activities and Training plans. One desktop-only layout matrix was skipped in the phone project. The browser checks covered both themes and displayed the Apple Health automatic link in Recent changes. A matched rebuild and restart activates this change on the existing PR schema. The preceding PR build can read the stored completion and audit records.

## Strava copies

On 2026-12-27 the owner asked to count Watchletic once when Strava also writes the session and still count Strava-only workouts. The owner subsequently extended that preference to every Apple Health recording app. The [matching rules](../features/apple-health-import.md#strava-copies) and [proposed decision](../decisions/074-apple-workout-copies.md) describe the general rule, the automatic link exception and recovery. No phone permission change or new database migration is needed.

The initial Watchletic implementation was verified using synthetic iPhone uploads and PostgreSQL 17. `pnpm check` passed with 3,172 unit tests, including 18 matching cases. The production web and worker build passed. The full integration run passed 1,504 tests across 78 files. After the final import refactor, the focused run passed 95 tests across matching, Apple import and Trainer integration. All 34 Watchletic cases passed again with checks for a stale Undo and retained athlete observations.

All 16 Chromium checks passed against a restricted database role on an isolated build. Desktop and phone layouts in both themes covered the morning duplicate, evening Strava-only run, owner Undo, history replay, Apple Health setup and manual workout logging. The four matching cases passed again on that build. Real phone source labels and differences between timers remain unverified. No private instance was changed.

For the extension to all named Apple Health apps, `pnpm check` passed with 3,179 unit tests. The production web and worker build, 356 integration tests across ten related suites and all 16 desktop and phone browser checks passed. Synthetic uploads covered Watchletic, Apple Watch, WorkOutDoors, Garmin Connect and a previously unseen app name. A second possible original restored the Strava entry. Correcting an unknown source allowed a new match.

### PR 565 review

The [review](https://github.com/bidulelabs/athlete-panel/pull/565) identified two ways an owner could lose access to a Strava recording. The owner can now [page through Training history](../features/training-workspace.md) to review older matches. The workspace still returns at most 50 summaries. Restoring a copy is final, even if the preferred app later deletes the workout. Update Training 2.66 and contracts 2.91 together with the generated registry and web and worker builds using the [usual upgrade](../development.md#coordinated-upgrades-and-plugin-activation).

Local verification passed on synthetic data. The focused run passed 131 tests, including a single upload of 51 pairs with tied timestamps, a later write between reads, a successful restoration from the second page and rejection of a second Undo after deletion or exclusion. `pnpm check` passed 3,180 unit tests and the production build passed. All 22 desktop and mobile browser checks passed, including Older, Undo and Newer in the same sheet, manual logging and denied access to owner history through an agent token. The [visual review](https://github.com/bidulelabs/athlete-panel/blob/bfdf1bfae72e1fcd4d6bb7d9610c6be9cce024e9/docs/images/565-apple-history/ui-review.json) uses the same first 50 synthetic edits on both builds with two older matches on the updated build.

The [rollout review](https://github.com/bidulelabs/athlete-panel/pull/565#discussion_r5068114371) identified the required composition refresh. On a disposable v0.21.0 database, the new startup check refused the old composition, then passed after `pnpm db:migrate` with runtime role provisioning. The migration ledger stayed at 41 rows. The full integration run passed 1,511 tests across 78 suites. After moving Plan actions below the sheet, the 22 browser checks passed on a fresh synthetic database. The gallery compares the same edits and empty state on both builds in both themes and includes the older matches on the updated build.

### Different pause handling

The [timer comparison](../../plugins/apple-health/workout-copies.ts) now considers elapsed and paused time when two apps report different durations. The athlete can use the original duration and distance to review weekly volume without losing independent Strava sessions. [Matching rules](../features/apple-health-import.md#strava-copies) · [Decision](../decisions/074-apple-workout-copies.md)

Six synthetic regression checks failed against the earlier matcher. On a fresh disposable database, the v0.21.1 upload endpoint counted an indoor run, its Strava copy and a later Strava run as three sessions on both the initial upload and a repeat. After replacing only the matcher, resending the identical batch twice counted two sessions each time. The original heart rate and the independent Strava run remained intact. No private instance or phone was used.

Local verification passed on synthetic data. The focused run passed 126 checks across copy matching, Apple Health normalization and import. `pnpm check` passed with 3,194 unit tests. The production web and worker build passed. All 16 desktop and mobile Chromium checks passed in light and dark themes, covering the retained recording, a separate Strava workout, Undo, replay and manual logging.

### Indoor flags and repeated Strava writes

The owner asked to cover both cases in [PR 567](https://github.com/bidulelabs/athlete-panel/pull/567). The [matching rules](../features/apple-health-import.md#strava-copies) keep the original classification for closely matching runs. When identical Strava recordings share one original, each can be restored independently. The [importer](../../plugins/apple-health/import.ts) checks all replaced IDs before linking to a plan so an additional copy cannot undo an earlier unlink.

Four new matching checks failed on the previous PR revision. On a disposable database, v0.21.1 and the initial PR each counted seven synthetic activities. The update counted three on the same upload and on a reverse-order resend. The original run, the original treadmill workout and a separate Strava run remained. All 150 focused checks passed, including withdrawal of the original, conflicting automatic links and Undo. The production build and 16 desktop and mobile Chromium checks passed in both themes. `pnpm check` passed with 3,213 unit tests. No private workout data was used in the test fixtures.

### Long stops, shorter exports and repeated runs

The [matching tests](../../tests/unit/apple-workout-copies.test.ts) reproduced 13 missed patterns with synthetic runs. Six vary the timers and end times, four combine pauses with different indoor flags and three include multiple exports. Each checks both upload orders, Strava alone, unknown sources and competing originals. The [import test](../../tests/integration/apple-health.test.ts) checks weekly duration and distance, stable IDs on replay and restoration after the originals are withdrawn. [Matching rules](../features/apple-health-import.md#strava-copies) · [Decision](../decisions/074-apple-workout-copies.md)

On one disposable database, the v0.21.1 importer counted 43 synthetic records and the previous PR revision counted 41. Resending the same history with the revised importer counted 13 originals and 13 independent Strava sessions. A reverse-order resend preserved all 17 matching decisions. Withdrawing the originals restored all 30 Strava IDs. A separate local check passed 30,192 input orders with different writers, indoor flags and conflicts.

All 178 focused checks, `pnpm check` with 3,240 unit tests and the production build passed. The 16 [desktop and mobile browser checks](../../tests/e2e/apple-health.spec.ts) included shifted indoor copies, Undo, replay and manual logging in both themes. Verification used synthetic data. Live phone uploads and private deployment remain unverified.

### Repeated exports with different indoor flags

When reviewing weekly volume, the athlete needs the recording app’s active time once, even if a delayed indoor export arrives after a standard Strava copy. Five synthetic regression checks failed before the change. The [group tests](../../tests/unit/apple-workout-copies.test.ts) exercise all six orders for each pair of exports and its original, including the tolerance limits. The [import tests](../../tests/integration/apple-health.test.ts) check late arrivals, originals arriving last, weekly totals, shared history, replay, Undo and independent Strava sessions.

All 222 focused checks passed. `pnpm check` passed with 3,225 unit tests and the production build passed. All 20 desktop and phone browser checks passed, including automatic matching, Undo and manual workout logging in both themes. Rechecking older runs requires a history resend after upgrading. No private deployment or live phone upload was tested.

### Distance sports and independent Strava workouts

The athlete needs the week's actual distance and active time to decide whether to adjust the next session. The [matcher tests](../../tests/unit/apple-workout-copies.test.ts) exercise nine synthetic cases across ten workout types. Four pairs differ in how Strava counted pauses. Two groups have a delayed export. The other cases cover a disagreement between apps over the same interval, two uninterrupted Strava timers and a summary of two segments. The first run failed 86 of those 90 checks. Separate, adjacent and partial workouts stay visible.

The [database tests](../../tests/integration/apple-health.test.ts) exposed a correction that reversed the preferred writer after Undo. The importer now keeps both recordings in that case. All 374 focused checks passed. An isolated rehearsal also verified all 24 separate upload orders of a summary, two segments and a segment export for each of ten sports. Reverse replay and summary withdrawal preserved an independent Strava session in all 240 sequences.

`pnpm check` passed with 3,357 unit tests. The production build and 20 desktop and phone checks passed, covering Apple Health matching, Undo and manual workout logging in both themes. The change runs on upload with no background scan, schema change or new permission. No private deployment or live phone upload was tested.

### Uninterrupted workouts and short final segments

The athlete needs weekly volume to include independent Strava sessions and count each complete workout once. The previous matcher failed 29 new checks. It treated equal pauses, including two zeroes, as evidence for different finish times. It could also hide a complete summary as a copy of the first segment before considering a short finish.

The [matching tests](../../tests/unit/apple-workout-copies.test.ts) now require recorded pauses to explain large timer differences. They check a complete summary before ordinary copies, including competing recordings that extend to the finish. The [import tests](../../tests/integration/apple-health.test.ts) cover corrections, late segments, Undo, withdrawal and replay. A 10 km segment and a 200 m finish count as one 10.2 km workout. A separate 200 m session starting at the finish brings the weekly distance to 10.4 km. Shared history shows the same two sessions.

All 404 focused checks passed. A separate synthetic check covered 5,080 combinations of timer differences, segment durations, gaps and input orders across ten sports. All 240 individual upload sequences for a short finish and an additional first-segment export preserved the adjacent Strava activity through reverse replay and withdrawal of the summary. The earlier 240 sequences with a longer finish passed again.

`pnpm check` passed with 3,383 unit tests. The production build and 20 desktop and mobile checks passed with retries disabled, covering Apple Health and manual workout logging in both themes. No private deployment or live phone upload was tested.

### Undo after a combined match splits

The owner needs to correct weekly volume when a later recording changes which workouts count. Two [import tests](../../tests/integration/apple-health.test.ts) reproduced the missing Undo after another recorder matched only the final segment. One case included an older independent decision for that segment. The [importer](../../plugins/apple-health/reconcile-copies.ts) now checks the entire group and its deletion revisions before reusing a decision. A split creates a new entry for the remaining hidden recording. The older combined Undo still fails safely.

All 406 focused checks passed. An isolated database check exercised 24 arrival orders across ten sports. All 240 sequences preserved an independent Strava workout and the first segment’s own export decision through the split, Undo and replay. The production build, `pnpm check` with 3,383 unit tests and 20 desktop and mobile checks in both themes passed. Verification used synthetic data with no private deployment or phone upload.

### Overlapping runs ranked by distance

The athlete needs weekly distance to count a run once while still including a separate Strava workout. The first synthetic import counted six sessions instead of three. The [matcher tests](../../tests/unit/apple-workout-copies.test.ts) cover near-identical Strava timers, a summary supported by both segments, ambiguous overlaps and an indoor export already matched to the first segment. The [import tests](../../tests/integration/apple-health.test.ts) check shared history, totals, later uploads, links, source exclusions, withdrawal and Undo after a correction.

All 246 focused checks passed. In a separate isolated database check, all 24 orders of four individual uploads kept the summary and the independent run through replay, then restored both segments on summary withdrawal. `pnpm check` passed with 3,239 unit tests. The production build and all 20 desktop and phone browser checks passed, including matching, Undo and manual workout logging in both themes. Rechecking older runs requires a history resend after upgrading. No private deployment or live phone upload was tested.

### Confirm source exclusion

The [source confirmation](../../plugins/apple-health/client.tsx) lets the athlete review the impact on recorded volume and linked sessions before excluding an app. Excluding Strava also affects independent recordings. [Automatic matching](../features/apple-health-import.md#strava-copies) continues to work with both sources included. This change uses the existing owner operation and adds no migration or permission.

The [browser checks](../../tests/e2e/apple-health.spec.ts) covered cancellation, keyboard focus, a failed request, a confirmed exclusion, Calendar and inclusion. The first run passed all 18 Apple Health and manual logging checks on desktop and phone in both themes. A separate 320-pixel phone check used a 255-character name and a delayed response to verify wrapping, one request and focus restoration. All 178 focused checks, the production build and `pnpm check` with 3,240 unit tests passed locally.

The Apple Health review uses matching synthetic status responses with a fixed upload time and a separate unpaired state. The Settings review shows the shared iPhone instructions with an example address. All captures use isolated builds and synthetic records.

### Open Apple Health from Settings

The [Manage dialog](../../plugins/athlete/activity-source-dialog.tsx) makes it easier to check imports before reviewing training volume. The visual comparison uses a synthetic connection waiting for its first iPhone test. The [browser regression](../../tests/e2e/onboarding.spec.ts) cancels a disconnect, opens Apple Health from the keyboard and sends a connection test with the original token. The change applies to the shared activity source dialog and leaves import and connection operations unchanged.

The previous build lacked an accessible connection description. On the updated build the regression passed twice on each device after the size check allowed the opening animation to finish. Separate checks at 320 × 480 and 568 × 320 verified visible footer controls and focus restoration for all four sources. The welcome setup comparison covers the same dialog inside the wizard. The production build, 80 integration tests, 68 browser checks including the rerun and `pnpm check` with 3,240 unit tests passed locally.

### Review workout uploads

The [Apple Health page](../../plugins/apple-health/client.tsx) helps the athlete check that a session arrived before reviewing weekly volume. The sync comparison covers a tested connection with no upload, an excluded Strava source, an unresolved issue and recovery instructions. The source review covers the usual upload and first pairing. Both use synthetic status responses on isolated builds. Source selection, automatic matching and phone permissions are unchanged.

The [browser regression](../../tests/e2e/apple-health.spec.ts) checks missing and zero values, cross-year and single-day ranges, partial issue lists, a failed refresh with previous data retained, retry and navigation to Activities. Additional layout checks cover a 255-character source and 400-character issue at widths from 320 to 1,440 pixels.

## Workout sensor review

On 2026-12-31 the owner requested local implementation and regression tests for a chest belt, incidental Apple Watch readings and authorized agent access. The VPS is outside this change. [Decision 077](../decisions/077-apple-heart-rate-review.md) records the scope. [Sensor review](../features/apple-health-import.md#confirm-a-heart-rate-sensor) describes the eligibility limits and withdrawal behavior.

The performance question is whether an athlete has enough evidence to compare the two halves of a steady hour. A synthetic paused run has 5,007 elapsed seconds, 10,010 belt readings, seven watch readings and 4,999 observed seconds. During the selected hour the synthetic belt has 3,598 observations by second, 3,600 spanned seconds, means of 140 and 146 bpm and a 4.29% increase. The route has 3,580 reliable seconds in this window. These are fixture values.

Local verification used disposable PostgreSQL databases. Rehearsing migration 005 on a schema through 004 retained one staged and one attached sample, left the workout without an approval, and rolled back the test transaction. The focused Apple Health and activity comparison integration suites passed 159 tests. The built desktop and phone browser flows cover confirmation, reload and removal in both themes. No physical sensor, hosted pairing or live data was used.

The first combined phone verification on the updated base timed out on a 5,000-reading batch and delayed five following cases. After a sweep, PostgreSQL could estimate an empty table and repeat the entire matching subquery for every sample. The [regression](../../tests/integration/apple-health.test.ts) reproduces the stale statistics with two pages under a five-second statement limit. It timed out before the correction and passed on the first attempt after [materializing the changed links](../../plugins/apple-health/heart-rate-store.ts). The sample selection and the 48-hour limit are unchanged.

## Automatic sensor selection

On 2026-12-31 the owner requested automatic matching by default in PR #590, no new settings and manual confirmation only for ambiguity. The request covers regression tests and a branch push. It excludes VPS deployment. [Decision 078](../decisions/078-automatic-heart-sensor.md) records the approach.

The synthetic belt and Watch test verifies access to the steady-hour comparison before the owner opens the workout. It checks both arrival orders, distinct raw samples, observed seconds, excluded points and grant boundaries. The browser test checks the automatic label, removal and an unselected sensor picker when two sources qualify.
