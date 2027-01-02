# Feature: Activity summary coverage

For availability in your installed version, see the [changelog](../changelog.md).

## Purpose and scope

Show recorded activity duration and distance with their measurement coverage. Let the owner correct the sport used to group an imported activity. Providers supply recorded measurements.

Where an activity has a stored recording, the figures at the top of its detail are read from that recording rather than from the provider's totals, so the summary and the chart under it never disagree about the same ride. [Activity track charts](activity-track-charts.md) specifies which figures those are and why.

## Trainer and watch recordings

A [Trainer ride](trainer-control.md) is a cycling activity. The owner can review average power, heart rate and recorded zone time in its details. Activity Records compares the selected period's rides against Garmin and Apple Health cycling activities. A candidate needs start times within ten minutes and overlap of at least half the shorter recorded duration. These thresholds identify possible matches for review. Automatic linking uses the stricter conditions below.

- **Combine rides** counts the pair once in the workspace, charts and activity history. Trainer supplies duration and all its known measurements. The watch supplies only missing values. Both original identities survive importer retries. A watch already linked to another workout must be unlinked first.
- **Keep separate** retains two activities and dismisses that pair. Both actions check the revisions, require owner access and tolerate repeat submission.
- The selected dates apply to Trainer rides. Watch candidates can start on the previous or following date when the recordings overlap across midnight.
- When Garmin or Apple Health corrects a combined recording, the linked workout follows the updated Trainer distance. A withdrawal removes the watch's contribution and preserves the Trainer completion. A sport correction away from cycling ends the combination and shows the corrected watch activity separately. If it returns to cycling, combining it again requires a new review.

[Trainer integration tests](../../tests/integration/trainer-ride.test.ts) cover both decisions, midnight matches and Apple Health corrections and withdrawals. [Garmin tests](../../tests/integration/garmin.test.ts) cover distance and sport changes. The new [Activity Records migration](../../plugins/activity-records/migrations/007-trainer.sql) stores private samples and review decisions.

### Workout ride recordings

[Request #458](https://github.com/bidulelabs/athlete-panel/issues/458) extends the existing pair decision to Calendar and Training plans. Link the first cycling recording using the normal workout flow. In the workout details, select **Ride recordings** to inspect both originals, including a pair combined in Activities. Select a different date to find a missed recording or refresh after a delayed sync. Suggested matches use the same overlap rule. A manual selection needs explicit confirmation even when start times coincide.

| Action | Expected outcome |
| --- | --- |
| Link both recordings starting from Garmin or Trainer | A single Trainer completion supplies recorded totals, including any gaps filled by Garmin. Preserve the existing status, notes, effort and log files. |
| Keep separate | Both activities still count. Suppress the suggestion and retain the option to combine by hand. |
| Unlink one source | Keep the other source and the log. Both activities are visible separately. Keeping Garmin requires a compatible workout sport and no other paired watch on the Trainer ride. |
| Select a recording already used elsewhere | Explain the conflict. Do not silently move a recording or replace another watch. |
| Repeat or retry a decision | Check the workout and both recording revisions under the write lock. Reject stale or incompatible choices and replay identical requests once. |

The private owner operations `ride-sources` (read) and `change-ride-sources` (write) use the [Trainer contracts](../../packages/contracts/src/trainer.ts). They require a workout ID and revision. Writes include both source IDs, their revisions, the reviewed pair state, the decision and a retry key. If another tab chose **Keep separate**, reopen the pair before intentionally combining it. Existing links remain valid. See the [decision](../decisions/052-workout-ride-sources.md), [integration coverage](../../tests/integration/trainer-ride.test.ts) and [browser checks](../../tests/e2e/ride-sources.spec.ts).

#### Automatic linking and Undo

The owner requested automatic pairing and recovery in [PR #459](https://github.com/bidulelabs/athlete-panel/pull/459). One recording must already be linked to a cycling workout. A completed Garmin scan can supply the second recording. A late Trainer save can also join a workout already linked to Garmin. If Trainer specifies a workout, it must be that workout.

| Check | Automatic link requires |
| --- | --- |
| Source and sport | One Garmin cycling activity and one Trainer cycling activity, both with positive durations. |
| Start times | At most five minutes apart, including across midnight. |
| Duration difference | At most 10% of Trainer's duration in either direction. |
| Time together | The two recorded intervals overlap by at least 90% of the shorter duration. |
| Ambiguity | Each recording has only one plausible counterpart using the broader ten-minute and half-duration review thresholds. |
| Ownership | No conflicting workout, other paired recording or prior decision on this pair. |

A private workspace notification shows the workout and the recording that will remain after **Undo**. The notice survives reload and a closed browser. Dismiss it to keep the pair. **Ride recordings → Undo automatic link** remains available. Undo keeps both activities, restores the first source and its link method, retains subsequent log edits and marks the pair **Kept separate**. Source corrections still apply to the original data. A stale action requires a fresh review. While a Garmin-first automatic link is active, Activities withholds additional watch matches for the same Trainer ride and rejects stale combination requests so Undo can always restore Garmin.

The owner operations `ride-link-notices` and `dismiss-ride-link` use the [ride contracts](../../packages/contracts/src/trainer.ts). Undo uses the same revision-checked removal as manual review. Run `pnpm db:migrate` for [migration 008](../../plugins/activity-records/migrations/008-automatic-ride-links.sql) when upgrading the app and worker together. Previous decisions remain unchanged. No historical sweep runs. [Threshold tests](../../tests/unit/ride-matching.test.ts) · [Garmin job tests](../../tests/integration/garmin.test.ts) · [Verification](../plans/workout-ride-sources.md)

## Intended behavior

Specification status: approved scope. Requirement source: [issue #75](https://github.com/bidulelabs/athlete-panel/issues/75) and the owner's request to implement it on 2026-11-02.

- Sum known duration and distance independently, using exactly the activities displayed by the active date, sport, subgroup and title-search filters.
- When some measurements are missing, label the known sum as partial and show the missing-activity count for that metric.
- Preserve measured zero as a known measurement. Never replace unknown values with zero or estimates.
- Distinguish fully measured, all-unknown and empty selections. Coverage must stay legible on desktop and phones in both themes and both unit systems.

Presentation choices: the headings are **Recorded time** and **Recorded distance**. A mixed selection shows the sum with **Partial · N activities missing duration/distance**. An all-unknown metric shows a dash with its missing count. A fully measured metric shows its value and recorded-activity count. An empty selection shows zero imported sessions, **No activities in this selection**, and dashes for the two measurements. Singular counts use **activity**. The existing empty list and filters remain available.

Activities owns its dates, like [Health](health-history.md): a fresh visit shows the last 30 calendar days ending today in the athlete's time zone, and the owner can select 7, 30 or 90 days, step to the previous or next period, or jump to an end date that is not in the future. The period is read with its own dates through the authenticated workspace read and does not move Calendar's selected date; it starts again at 30 days when the page is reopened. When a read fails, including the one that follows a saved change, the page shows the error with **Try again** instead of the previous list, so a saved correction is never hidden behind old data. After a sport correction, the editor and **More actions** close. Reopening **More actions** while the period reloads shows **Correct sport** and **Link a workout** disabled until the new data arrives. The summary, the filters and the list use the same period. [Test](../../tests/e2e/activities-date-range.spec.ts)

Before linking a recording, the selected workout’s full title, date, sport and planned duration appear below the picker. The preview updates with the selection and wraps within the dialog on a phone. When a recording replaces a manual log, review shows its local day as the new performed date. The scheduled date stays the same.

The Activities page uses the shared heading without an eyebrow. Its **Garmin import** and **Apple Health** buttons sit beside the heading on a wide screen and under it on a phone, never over it. It shows readable coverage text with **Partial** emphasized, and a compact session count on phones. Search and sport/subgroup controls stay together. The sport control appears only when the period holds more than one kind of activity (sport and subgroup), or while a sport filter is active, so it never disappears under a selected filter. An empty period without filters reads **No activities from 1 Dec to 21 Dec**. The search, sport and subgroup are kept in the page address (`/activities?sport=running&subgroup=trail_running&q=long`), so a reload or a return with Back shows the same list, and the sidebar link to Activities resets them; the dates are not, and an unknown sport or subgroup is ignored. **Clear filters** resets search, sport and subgroup while preserving the selected date range; it is also available in the filtered empty state. Desktop activities use a semantic table. Narrow layouts show each activity's title, sport, date, labeled measurements, linking status and a 44px **View** action without horizontal scrolling. Missing row measurements say **Not recorded**; known zero retains its formatted value. View buttons name their activity for assistive technology and retain the existing detail dialog and focus restoration.

### Log completeness

Specification status: approved scope. Requirement source: [issue #411](https://github.com/bidulelabs/athlete-panel/issues/411).

Above the summary, one sentence says whether the log of the selected period is complete. It follows the dates only, not the search, sport or subgroup filters, and is built from the workouts and activities the page already loads. A planned session counts as having nothing recorded when its date is before today, it is not a rest day and it has no completion; a skipped session is recorded. An import counts as not linked when no workout completion refers to it.

| Period | Sentence |
| --- | --- |
| Nothing planned, imported or logged by hand | **Nothing planned or recorded in this period.** |
| No past planned session without a record and every import linked | **Everything planned is logged.** |
| Past planned sessions without a record | **2 planned sessions have nothing recorded.** (**1 planned session has nothing recorded.**) |
| Imports no workout links to | **1 imported session is not linked.** (**3 imported sessions are not linked.**) |
| Both | **2 planned sessions have nothing recorded · 1 imported session is not linked.** |

Each part is a button. **… have nothing recorded** lists those sessions, oldest first, as links that open the workout in Calendar. **… not linked** filters the table to imports with no workout (`/activities?link=unlinked`) and a second press, or **Clear filters**, shows every row again. When a manual session falls on the day and sport of an unlinked import, a line under the sentence warns that it may be the same session. This is the same check as the week summary in Calendar. Nothing is matched or merged automatically.

Sessions logged by hand (completion source **Manual**, not skipped) are rows of the table next to Garmin and Apple Health activities, with **Manual** in place of the provider, **Logged manually** in the planned session column, their recorded duration and distance (**Not recorded** when missing) and a **View** link that opens the workout in Calendar. They follow the date, search and sport filters, and are hidden while the unlinked filter is on. **Imported sessions**, **Recorded time** and **Recorded distance** still count provider activities only.

### Activity details

Calendar and Activities use the same recording detail. Top-level records dock on wide screens, while a recording opened from an editor stays modal. Show sport-relevant measurements with local time, source and any inferred date. Same-day choices show signed differences in words and open a review with the chosen target. The all-date picker remains available. Selecting a plan does not commit a link. Explain replacement of manual actuals before confirmation. For linked workouts, focus **Keep linked** first when reviewing unlink. Explain that unlink keeps the recording but clears the workout log, feedback and file associations. The original files stay in the library.

The Calendar and Activities popups share the same measurements. Positive recorded duration and distance give average pace for runs and average speed for rides, in the athlete's units. Peak heart rate and elevation loss appear when supplied. Local start time uses the athlete's timezone, or the browser timezone when no profile is available. The source row opens **Source & time** with UTC and the calendar date source. The measurements view includes available Garmin load and power values.

**Heart-rate zones** shows five bars with recorded durations when Garmin supplies time in zone. Shares use the sum of recorded zone time and appear when all five durations are known and their sum is positive. Partial data shows the known times and labels unavailable zones. A measured zero shows **0s**.

Apple Health runs and rides with usable readings show **Athlete Panel running zones** or **Athlete Panel cycling zones**. Each bar displays its BPM range, duration and share of covered time. The popup shows the covered portion of the workout’s elapsed time. Charts use current profile thresholds, and readings with no qualifying intervals leave the chart hidden. When thresholds are missing, the popup links to **Settings → Profile & zones**. [Apple Health heart-rate import](apple-health-import.md#heart-rate-zones)

In **Activities**, the window of a linked activity shows the title under **Linked workout**. The link opens Calendar on the workout's day with the workout open ([test](../../tests/e2e/activity-linked-workout-link.spec.ts)).

In **Activities**, the window of an unlinked activity offers individual reviews of compatible plans on the same day and **Create from recording** when eligible. For other dates, **More actions → Link a workout** opens the same **Link workout** window as Calendar with compatible workouts across dates, including same-day candidates first ([test](../../tests/e2e/activity-create-workout.spec.ts)).

### Correct an activity’s sport

The owner approved this feature on 2026-12-01 for an Apple Watch hike that was actually a ski tour. The same control applies to Garmin recordings. [Decision and task record](../decisions/028-imported-activity-sport.md)

In **Activities** or **Calendar**, open the recording, choose **More actions → Correct sport**, select a sport group and optional subgroup, then **Save sport**. From a linked workout in Calendar or Training plans, open the recording from the source row first. For a ski tour, choose **Winter sports → Ski touring**. The sport, filters, charts and recorded totals update for that activity. The details identify the type the provider recorded. Apple’s generated title follows the selected sport. Garmin’s activity name comes from Garmin.

A resend can update the source classification, measurements and route. The owner’s correction stays active even if a sync later reports the same sport. **Edit sport → Use imported sport** restores the latest imported classification, including an unresolved type. Saving the provider’s exact resolved sport group and subgroup in the picker also restores it. Both actions appear as a reset in Recent changes, and future syncs follow the provider’s classification. Choosing **Other** for an unresolved recording explicitly resolves it as Other. Edits are local to Athlete Panel.

Changing a recording from Road running to Trail running keeps its link to a Road running workout and preserves the workout label, status, notes, effort and logged weights. Changing the main sport of a linked recording, for example from Running to Cycling, requires **Unlink and save**, which returns the named workout to Planned and clears its logged results, notes, reason and perceived effort. If the workout has recorded exercise weights, the confirmation explains that it also clears them. **Cancel** keeps the link and the sport. After saving, the owner can choose a compatible session through **Link a workout**. **Training plans → Recent changes → Undo** restores the entire edit, including the previous link and annotations, when later changes permit it.

From recording details, [track a benchmark](workout-benchmarks.md) using the whole recording or a saved lap. Confirm the same climb before comparing its elapsed time.

## Acceptance scenarios

| Situation | Expected observable result | Verification |
| --- | --- | --- |
| Correct a two-hour Apple hike to ski touring | Two recorded hours move to ski touring. The activity keeps its ID, measurements and GPX. Scoped history uses the selected sport | [Apple import tests](../../tests/integration/apple-health.test.ts) |
| Garmin refresh or Apple resend after a correction | Updated provider facts and the local sport coexist. Reset follows the latest provider classification | [Garmin import tests](../../tests/integration/garmin.test.ts) and Apple import tests |
| Existing link, stale edit or pending match | Confirmation checks both reviewed revisions. Unlink and edit commit and undo together. A delayed Garmin matcher respects the edit | Import tests and [desktop and phone scenarios](../../tests/e2e/activity-sport.spec.ts) |
| Two valid Garmin activities: one has 5,400 seconds and 42,000 metres; the other omits both | 1h 30m and 42.0 km (26.1 mi), each partial with one missing activity | [Normalization and calculation tests](../../tests/unit/activity-summary.test.ts); [browser tests](../../tests/e2e/activity-summary.spec.ts) |
| Duration and distance have different gaps | Each value has its own recorded/missing count | Calculation and browser tests |
| Known zero with a missing neighbour | Zero remains a measured contribution; the missing neighbour keeps the metric partial | Calculation and browser tests |
| All measurements unknown | Dash and missing count, never a measured zero | Calculation and browser tests |
| Empty or fully measured selection | Empty state with no invented measurement, or complete sum with recorded count | Calculation and browser tests |
| Change dates, sport, subgroup or search | Counts and sums update from the same filtered activities, excluding records outside either date boundary | Browser tests |
| Desktop/phone, light/dark, metric/imperial | Visible coverage, correct units and no horizontal overflow, including 320px phones | Browser tests and rendered inspection |
| Narrow activity list with long titles and missing values | Measurements and the View action remain reachable without sideways scrolling; keyboard inspection restores focus when closed | Browser tests and rendered inspection |
| Period with one kind of activity, none, or a sport filter still active | The sport control is hidden for one kind or none and stays while a sport filter is active; an empty unfiltered period names its dates | Browser tests |
| Filtered empty selection | Clear filters restores all sports and title matches without changing dates | Browser tests |
| Garmin or Apple Health activity details | Recorded pace or speed uses profile units. Peak heart rate and elevation loss appear when supplied. Local and UTC start times describe the same instant | [Calendar browser tests](../../tests/e2e/calendar-cards.spec.ts) and [Apple Health browser tests](../../tests/e2e/apple-health.spec.ts) |
| Past planned session with no completion, import with no workout, sessions logged by hand | The sentence names each missing part and links or filters to the matching rows. A manual session is a **Manual** row with a **View** link to its workout | [Sentence tests](../../tests/unit/log-completeness.test.ts); [browser test](../../tests/e2e/activities-log-complete.spec.ts) |
| Complete, partial, all-zero or missing zone times | Complete positive data has duration and percentage labels. Partial and all-zero data show available durations. Workouts without zone times omit the chart | [Activities browser tests](../../tests/e2e/activity-summary.spec.ts) and Calendar browser tests |

## Observed implementation

[Log completeness](../../plugins/activity-records/log-completeness.ts) reads the planned sessions, imports and manual completions of the period and reuses the training summary for manual sessions and the possible-duplicate check, so Activities and the Calendar week agree.

Both popups share the [sport editor](../../plugins/activity-records/sport-editor.tsx). Activity Records owns the [owner operation](../../plugins/activity-records/set-sport.ts) and [import merge](../../plugins/activity-records/sport-correction.ts). See the [sport correction execution record](../plans/activity-sport-correction.md) for verification and release details.

[ActivitiesPage](../../plugins/activity-records/client.tsx) passes its existing filtered list to the plugin-local [metric summary](../../plugins/activity-records/summary.ts). The helper returns the known sum (or null), known count and missing count independently for each metric. Existing shared formatters and `Stat` hints render the result. [Plugin-local styles](../../plugins/activity-records/client.css) let the explanation wrap, give the two measurements a shared row on phones and reflow the activity table at narrow widths.

Both popups render [ActivityMetrics](../../plugins/activity-records/activity-metrics.tsx) from the authenticated workspace's existing records. The `activity-detail` slot passes the current activity to enabled contributions. Apple Health supplies its run and ride zone chart through this slot. Garmin’s recorded zone values use the same bar display. Viewing and filtering use the recorded values and read-only calculations. Explicit workout linking continues through the existing training flow.

## Verification and release details

Use the [development verification workflow](../development.md#verification) with synthetic records. Actual results and deployment limits are recorded in the [task record](../plans/activity-summary.md). Tests establish presentation and synthetic normalization behavior, not the frequency of missing data in real Garmin accounts.

Summary presentation can roll back with the previous code. Once a sport correction has been saved, older binaries require their matching pre-upgrade backup because they also validate stored activity and audit fields.
