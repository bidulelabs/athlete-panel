# Feature: COROS import

## Purpose and scope

Bring COROS watch activities, sleep and fitness metrics into the same calendar, history and charts as Garmin and Apple Health, and send planned workouts to the watch. The plugin is optional and ships disabled. Once enabled, it reads nothing until an account is connected or a file uploaded. The channels it uses and why are recorded in [ADR 058](../decisions/058-coros-unofficial-api.md).

## Intended behavior

For [elapsed benchmarks](workout-benchmarks.md), preserve a single FIT session’s `totalElapsedTime` alongside the usual timer duration. Its recorded average power qualifies only if the timer and elapsed times agree. Training Hub summaries and multi-session totals do not establish an elapsed clock.

### Enable

Choose **Set up** beside COROS in **Settings → Activity sources** or welcome setup. Select **Import FIT files**, **Sync activities** or **Sync sleep and daily health**, then **Continue**. The same activation is available in **Plugins**. Until enabled, the application blocks callbacks, imports and watch sync. Existing connections, permissions and sync checkpoints survive a disable. Re-enable can resume previously approved exports. See [managed integrations](../development.md#managed-integrations).

### Connect

Choose **Manage → Open COROS** in [Activity sources](first-time-onboarding.md#settings-and-existing-installations). Review the latest activity and sleep sync times separately from the connection label. Counts describe all saved COROS activities and health days. The page shows **No sync yet** when a connected service has no timestamp. With no Training Hub account, file and sleep access come before the optional sign-in.

Confirm **Reconnect sleep data** before leaving for COROS. A new authorization can reset tracking for workouts sent through that connection. Cancel or Escape returns to the button without opening authorization.

Both the guided setup and the COROS page ask for confirmation before removing saved access. **Cancel** or Escape leaves the connection and workout tracking unchanged. Confirming **Disconnect sleep data** removes only the sleep authorization and stops tracking workouts sent through it. Training Hub stays connected, and imported history stays available. Previously sent workouts may remain in COROS and be sent again after reconnection. **Disconnect COROS** removes both connections.

- **Sync activities** asks for the COROS email, password and region (**Europe**, **Americas and rest of world** or **China**). New connections use the service’s default history of 365 days. The server stores an encrypted password hash. **Disconnect** removes both credentials and sent-workout tracking, keeping imported history.
- **Sleep, steps and stress**: **Connect** opens COROS's own sign-in (OAuth). The link is valid for 15 minutes and works once. **Disconnect** removes the tokens. Disconnecting or connecting again also forgets the workouts sent through this connection, since the next one may be another account; the page lists those still ahead, to delete in the COROS app. It works without the COROS password: the last 7 days are then imported every hour and workouts can be sent, but there are no activities, no older history and no profile values.
- **Import FIT files**: upload FIT files exported from the watch or COROS app, up to 25 MiB each. No account is needed. The activity is dated with the watch's UTC offset, or in the profile's time zone when the file has none or an impossible one.

### Sync

The history is read in 28-day windows from the earliest date, then the last 30 days on each **Sync now** and after each connection. While a sync runs, the button turns and a line says whether it is queued, importing which window, retrying or finished, with the number of activities and health days. **Last job** shows the latest run, even when it was a different kind. An incomplete history scan alone never implies a job is running. A completed sync message requires a completed job and a fresh sync timestamp. A paused or failed import keeps its recovery guidance.

An activity keeps one identity across sources: a FIT file replaces the API summary that starts at the same time, give or take 2 seconds, and a later API summary never overwrites a FIT file. One FIT file stands for one API activity, the nearest: another one within those 2 seconds is a second device and is kept. Health metrics reported by both the MCP and the Training Hub are kept once, the MCP value winning.

A reply COROS sends in a shape or wording this plugin cannot read fails the import with an error, and nothing from that window is saved. An empty period is not an error.

### Health metrics

Imported per day: resting heart rate, HRV, sleep score, time asleep and its phases, steps, stress, VO2max, threshold heart rate and pace, recovery, short and long-term load and their ratio. They appear in the health history and charts. When Garmin measured the same days, the two are never mixed: see [Health history](health-history.md) and [Charts](charts.md).

**Heart rate in the profile** compares COROS's resting heart rate (7-day average) and threshold heart rate (latest in 90 days) with the profile. **Use COROS values** copies them and sets the running zones from the threshold (90, 95, 102 and 106 %). Cycling zones and maximum heart rate are left alone. The copy goes through the same checks as an edit of the profile: it appears in the change history, can be undone, and marks the copied values **Device estimate**, keeping the source of the others. It is refused, and nothing changes, when the resting heart rate is not below the maximum.

### Workouts on the watch

Off by default. Tick **Send planned workouts to the watch (writes to your COROS calendar)** to send the planned workouts of the next 90 days. Changing a planned workout updates it on COROS. Only the title, date, steps and exercises are sent: notes and exercise instructions are private and never leave. The description of a workout sent through the MCP ends with "sent by athlete-panel" and a random reference, such as "Ref. 1a2b3c4d.". Each connection sends what it can hold:

| Workout | Sent through | Without that connection |
| --- | --- | --- |
| Run, ride, trail run by distance | MCP | Waits until the MCP is connected |
| Trail run with a part that ends on time | Training Hub | Goes as an ordinary run through the MCP |
| Pool swim, strength | Training Hub | Waits until the COROS account is connected |
| Open water swim, other sports | Neither | Marked as not possible to send |

A workout leaves COROS when it is deleted, unplanned, marked as skipped, turned into a rest day, moved beyond 90 days or no longer possible to send. Workouts done and past days stay. Only the Training Hub can delete. It removes a workout sent through the MCP only when its calendar shows the reference sent with it: the MCP may be signed in to another COROS account, where the same workout may have been sent too. Without the Training Hub, when COROS refuses or when the entry is not recognised, the page lists the entries to delete in the COROS app. If the Training Hub sign-in is refused, the entry is kept for a later run.

Pausing COROS also stops sending, through the MCP included. Pausing, turning sending off or changing account stops a batch already running: this is checked right before each change made on COROS. A replaced workout is sent again first and its old entry removed after, so the watch never loses it; if the batch stops in between, both stay on the watch and the old one is removed when sending resumes. The rest goes then too. If one connection is refused, the other still sends what it can.

A refused connection is left alone for an hour: its waiting workouts show as refused, and the page gives the reason. **Send now** or connecting again tries it at once.

**Send now** is greyed out while sending is off. A job sends or removes at most 10 workouts per run and stops saving if another worker took the job over.

The [public demo](public-demo.md) allows reading only: connecting, importing, sending and copying profile values are blocked.

## Acceptance scenarios

- With Training Hub connected and sleep awaiting its first sync, verify that each has its own status. Cancel sleep reconnection, then disconnect sleep alone and check that Training Hub remains available. [Connection checks](../../tests/e2e/source-disconnect.spec.ts)
- Unit: [normalization and parsing](../../tests/unit/coros.test.ts), [unreadable replies](../../tests/unit/coros-replies.test.ts), [sync progress](../../tests/unit/coros-sync-progress.test.ts), [public demo](../../tests/unit/public-demo-hardening.test.ts).
- [Browser checks](../../tests/e2e/source-disconnect.spec.ts) cover cancellation and confirmation for sleep data and the full COROS account.
- Integration: [disconnection, sending and removal, skipped workouts, a batch stopped midway, a refused connection, MCP alone, FIT and API order, OAuth callback, profile copy](../../tests/integration/coros.test.ts), [last job](../../tests/integration/coros-status.test.ts).

## Observed implementation

- [Service](../../plugins/coros/service.ts): connections, import jobs and status. Counts come from the public API of [Activity Records](../../plugins/activity-records/public/server.ts).
- [Training Hub client](../../plugins/coros/transport.ts) and [reply validation](../../plugins/coros/normalize.ts); [MCP client and parsing](../../plugins/coros/mcp.ts).
- [Sending and removing workouts](../../plugins/coros/workout-sync.ts), in a leased job of its own. The watch mark uses the `workout-badge` slot of Host API 1.11.
- [Page](../../plugins/coros/client.tsx) and [OAuth return](../../apps/web/app/api/coros/oauth/route.ts).

## Upgrade

Back up and follow the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) or [local update](../development.md#updating-a-local-checkout). The host migration records the previous COROS state. It applies COROS SQL during the upgrade only if the previous release had it enabled. Start the [plugin manager](../development.md#managed-integrations) alongside web and worker. For a first activation from **Plugins**, choose **Enable** beside COROS. The manager runs its migration without another rebuild or restart.

## Known limits

- The Training Hub API is undocumented and may change without notice.
- Connect both to the same COROS account: the MCP does not say which account it uses, so the plugin cannot check. With two accounts, workouts sent through the MCP are only listed for removal. On 2026-12-23, on a real account, the Training Hub calendar gave back the full description of a workout sent through the MCP, reference included, so the plugin could remove it. If COROS hides or shortens it one day, these workouts are listed instead of removed.
- COROS keeps one Training Hub session per account: when the plugin signs in, the Training Hub website signs you out, and the reverse. The plugin signs in again by itself.
- A FIT file's start time has not been compared with the API's `startTime` on a real file yet. Beyond 2 seconds apart, the two would be kept as two activities.
