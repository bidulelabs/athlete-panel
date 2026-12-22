# Feature: Offline training calendar

## Purpose and scope

An athlete can open the phone app at a trailhead, pick a day and read the workout without reception. The saved view covers scheduled workouts and rest entries. Planning, completion logging and other workspace pages use the online application.

## Intended behavior

Approved for implementation through [issue 159](https://github.com/bidulelabs/athlete-panel/issues/159). A signed-in online visit automatically prepares the two previous calendar weeks, the athlete’s current week and the two following weeks. Use the athlete’s timezone, units and preferred week start. Browsing another range keeps these five weeks available. An active online app advances the window when a new week starts.

On connection loss the regular Calendar keeps its date controls, week grid, workout cards and detail panel. A **You’re offline** banner identifies the saved data. Opening the app again in airplane mode shows the same layout and theme. Workout edits and completion logging require a connection. If reception drops with a Calendar editor open, its unsaved fields stay in that tab and a notice tells the athlete to reconnect to save. Closing the editor while disconnected returns to the saved calendar. Reconnecting enables the athlete to submit the draft. Reloading the tab or reaching the offline access deadline discards the in-memory draft.

Saving runs silently during normal online use. Once the reader and every workout detail are saved, **Offline details** in the Calendar footer shows the covered dates and update time on request. If saving fails, Calendar shows a notice near the title. An interrupted refresh preserves the last complete copy and its update time.

The installed app can reopen in airplane mode and show full descriptions, interval groups, targets, strength exercises and completion status for previously unopened workouts. Mark uncovered dates **Unavailable offline**. Refresh the copy after authenticated reconnection. Signing out or removing offline data clears it. After manual removal, the next signed-in online launch resumes automatic saving.

Opening the saved calendar on a phone shows today's date in the athlete's saved timezone. A dated link opens its requested day. When the phone reconnects, the saved day and open workout stay visible until the live data for that week arrives. If the athlete browses to another week while waiting, Calendar follows the latest selection. A later reload uses the original Calendar address. A plain address opens today and a dated link opens its requested day. [Calendar navigation](training-workspace.md#persistent-calendar-navigation-and-day-creation)

The approved [workout files](workout-files.md) extension includes all preparation images, GIFs and PDFs in this range. A missing file leaves the saved workout readable. **Offline details** lists available and missing files. An online refresh retries missing data.

## Acceptance scenarios

| Situation | Observable result | Verification |
| --- | --- | --- |
| First signed-in visit, including an unvisited past week | All 35 dates use the athlete’s week boundary and prescribed dates, including plan-relative sessions. Workouts on both ends of the saved range open after a visit to a different month | [Projection tests](../../tests/unit/offline-calendar.test.ts), [Browser scenarios](../../tests/e2e/offline-calendar.spec.ts) |
| Online saving succeeds, fails or stalls | A successful save puts the dates in the collapsed footer details. A failed or stalled save shows a notice and leaves the online calendar usable. The next authenticated workspace refresh retries the save | [Browser scenarios](../../tests/e2e/offline-calendar.spec.ts) |
| Cold home-screen launch without connectivity | A past interval workout and strength instructions open with their completion status. Uncovered dates are identified | [Browser scenarios](../../tests/e2e/offline-calendar.spec.ts) |
| Reception drops with a saved workout open | The same week and workout stay open. The calendar shows the offline banner. Editing returns after the app reconnects | [Browser scenarios](../../tests/e2e/offline-calendar.spec.ts) |
| Connection drops while adding a workout or typing completion notes | The draft stays open, submission waits for reconnection, and the athlete can save once or cancel | [Browser scenarios](../../tests/e2e/offline-calendar.spec.ts) |
| Connection drops while correcting an imported activity’s sport in Calendar | The selected sport stays in the editor. Saving a correction or restoring the imported sport becomes available after reconnecting | [Activity sport scenarios](../../tests/e2e/activity-sport.spec.ts) |
| The instance is behind a gateway that denies a request | The saved weeks retain their dates and expiry. A confirmed application sign-out clears them | [Browser scenarios](../../tests/e2e/offline-calendar.spec.ts) |
| The workspace and a plugin detect the same revoked login | Both wait for one cleanup attempt and share a single redirect to sign-in | [Session tests](../../tests/unit/workspace-read.test.ts) and [browser scenarios](../../tests/e2e/offline-calendar.spec.ts) |
| Connection breaks during refresh, then a desktop workout changes | The previous dates and update time survive. Reconnection fetches the latest workouts | [Browser scenarios](../../tests/e2e/offline-calendar.spec.ts) |
| Remove the copy or sign out | The saved view loses its private content, including in other open tabs | [Storage](../../plugins/calendar/offline/storage.ts) and [verification record](../plans/offline-calendar.md) |

## Observed implementation

The Calendar workspace slot builds an allowlisted, date-bounded [snapshot](../../plugins/calendar/offline/snapshot.ts) from the authenticated workspace. If the visible workspace response covers only the dates on screen, the contribution requests the complete 35-day range in the background. A workspace read that already includes all needed workouts can supply the copy directly. The device stores projected prescriptions, display preferences and preparation attachments. Log files and the library catalogue stay on the server. The saved strength workout includes prescribed weights and completion status. Recorded weights and equipment stay on the server. The online and saved calendars share the workspace shell, date navigation, calendar grid, cards and Training’s workout review panel. The month picker works in the saved view. Selecting a date outside the saved range focuses the “Unavailable offline” notice for that week. Saved weeks show planned totals and workout status from the device copy. The workout ID preserves the open detail panel across connection changes, and the sport key selects the same icon. The stored format requires both fields. An incomplete preview copy is replaced on the next successful online save.

An IndexedDB transaction replaces the calendar, retains available files by immutable ID and prunes files outside the window. Each [file write](../../plugins/calendar/offline/storage.ts) checks the active refresh, expiry and removal marker before committing the bytes and updating availability together. A removal marker prevents an earlier tab or an in-flight write from recreating cleared data.

The [service worker](../../apps/web/pwa/service-worker.js) serves the public reader and its bundled PDF worker when the calendar cannot reach the server. A private login grants up to seven days of offline access from the last successful authenticated refresh. Older sessions and public demo sessions can expire sooner. An expired offline copy can be refreshed by opening Calendar online with a valid login. **Offline details** shows that deadline in the online Calendar footer and in the offline banner. On reconnect the app recognizes its own unauthorized workspace response or a confirmed signed-out status from the instance. A gateway challenge leaves the saved copy available until its original deadline. If the browser clears its storage, open the installed app online again to prepare a new copy.

## Contracts and constraints

The workspace response carries the offline access deadline in its `X-Athlete-Session-Expires` header. The existing owner status endpoint adds `authenticated` alongside `configured` so the reader can verify this browser’s session on reconnect. Both responses use `Cache-Control: no-store`. [Response contracts](../../packages/contracts/src/responses.ts)

## Activation and verification

Use HTTPS on the private server, or localhost for development. On a phone use the browser’s **Add to Home Screen** or **Install app** action, then open the installed app online while signed in. Saving starts automatically. The feature also works in a supported browser tab. [Development and coordinated upgrades](../development.md#coordinated-upgrades-and-plugin-activation)

Calendar 2.7, Training 2.17 and Activity Records 2.6.2 need the matched composition and normal build/restart. The local device format is versioned independently of PostgreSQL. There are no new SQL migrations. Use the previous release’s matched recovery point to restore its composition metadata on rollback. The private browser copy can be removed from Calendar or through the browser’s site-data controls. [Execution record](../plans/offline-calendar.md)

Saved calendars retain the installation’s public demo flag. In the demo, workout notes show external links as text, including when a visitor opens the saved reader online. Older copies without the flag keep this restriction until refreshed.
