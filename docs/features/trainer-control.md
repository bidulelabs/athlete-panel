# Smart trainer control (Web Bluetooth FTMS)

## Purpose and scope

The owner can control an indoor smart trainer that implements Bluetooth Low Energy Fitness Machine Service (**FTMS `0x1826`**)—such as a Wahoo KICKR CORE—directly from the authenticated Athlete Panel workspace in Chromium browsers (**Chrome, Edge, Brave, Opera**) on **macOS, Windows, Linux, ChromeOS, and Android**. The optional personal source plugin ships bundled in the standard release, disabled by default, and supports instant live activation from **Plugins**. [Issue #273](https://github.com/bidulelabs/athlete-panel/issues/273)

Trainer drives resistance and records finished rides in [Activities](activity-summary.md). A separate Bluetooth heart-rate sensor is optional. The [recording decision](../decisions/048-trainer-recordings.md) explains how a watch can supply missing measurements. The app does not export FIT or TCX files.

## Intended behavior

The original [trainer request](https://github.com/bidulelabs/athlete-panel/issues/273) covers device control. The owner approved the [live metrics and recording extension](../plans/trainer-recordings.md) on 2026-12-18.

### Entry points and activation

- Bundled in `instance/composition.json` at `personal-plugins/trainer-control` (`enabled: false`, `activation: "live"`, Host API `^1.9.0`).
- When disabled (or omitted from a custom composition), the `/trainer` route returns the standard unavailable view, the **Trainer** sidebar item is hidden, and **Ride on trainer** is hidden from workout inspectors.
- Enabling it on **Plugins** immediately activates:
  1. The `/trainer` cockpit route (sidebar icon `Bike`), supporting both saved cycling workouts (from Calendar and undated Training plans) and **Quick ERG / Slope** mode without selecting a workout.
  2. The **Ride on trainer** action (`workout-actions` slot) beside **Duplicate** in Calendar and Training plans inspectors for cycling workouts (hidden on rest days and other sports).
  3. Plugins-row guidance (`plugin-settings` slot) explaining Chromium browser requirements, optional heart-rate pairing and automatic recording, and direct launch links.

### Browser platform matrix and fallback

- Requires a secure context (`https://` or `localhost`) and Web Bluetooth (`navigator.bluetooth`).
- Supported browsers: **Chrome, Edge, Brave, and Opera** on **macOS, Windows, Linux, ChromeOS, and Android**.
- Unsupported browsers (**Safari** on macOS/iOS, all **iOS/iPadOS** browsers, and **Firefox**) display an informational banner naming the supported Chromium browsers (and noting **Download ZWO** when [Cycling ZWO export](cycling-zwo-export.md) is enabled) with **Connect trainer** disabled, while keeping read-only workout profile preview usable.

### Prescription expansion and control modes

- **Fixed watts (`powerWatts`, `min === max`):** Runs in ERG mode directly without requiring a saved profile FTP.
- **Watt ranges (`powerWatts`, `min < max`, e.g., `180–220 W`):** Runs without requiring FTP. Defaults **ERG-first** to the **ERG midpoint** (e.g., `200 W`, ideal for single-speed **Zwift Cog** setups where no rear shifting is available), controlled by a persisted browser preference (**Zwift Cog / ERG-first: On/Off**), with a 1-tap switch to **Slope · Virtual Grade** (`+0.5%` default, `±0.5%` / `±1%` steppers, and 1-tap virtual resistance presets: `Easy 0%`, `Flat +1.5%`, `Tempo +3.5%`, `Climb +6%`).
- **Percentage of FTP (`powerPercentFtp`) and directional ramps (`powerRampPercentFtp`):** Require a saved cycling FTP (`1–3,000 W`) and otherwise link to **Settings → Profile & zones**. Ramps interpolate linearly every second in ERG mode, writing to Bluetooth only when the rounded watt target changes.
- **Non-power targets (`heartRateBpm`, `rpe`, `paceSecondsPerKilometer`, or unset):** Run in Slope / Free-ride mode with the target shown as a cue.
- **Lap-button (`endsOnLapButton`) and distance steps:** Run as open segments counting elapsed time until the rider advances with **Next / Lap**.
- **Repeats:** Single-level repeats expand with compensated whole-second rounding (up to 2,000 expanded segments).
- **Quick ERG / Slope:** Always available on `/trainer` without selecting a saved workout; defaults to **ERG · Auto-Watts** at 65% of saved FTP (or `150 W` when FTP is unset) with `±5 W` / `±10 W` ERG steppers, or **Slope · Virtual Grade** with `±0.5%` / `±1%` steppers and 1-tap virtual resistance presets.
- **Controls and profile.** Displays an explicit **ERG · Auto-Watts** vs. **Slope · Virtual Grade** switcher with a plain-language live rider cue, an inline **How ERG & Slope work** guide, a horizontal **Power-vs-Target** gauge bar, and a grounded SVG workout profile (Y-axis watt ticks, faint base columns beneath watt-range target bands, ERG midpoint lock line, and native hover tooltips).

### Following the workout

Read the target watts or slope, remaining interval time and three-second power across the top. The next step shows duration and target including power bias. The visual 3, 2, 1 countdown uses the audio cue clock and works while muted. The display also shows cadence, heart rate, workout progress and total time left. With a disconnected trainer, **Start timer** starts the clock manually. **Full screen** expands the ride surface. The app keeps pairing, mute, pause, mode and finish controls in the expanded view.

In the profile, horizontal distance measures planned time and height measures target watts. A ramp changes colour at each zone boundary. Ranges use the midpoint zone, free steps have a neutral marker, and open laps have dashed outlines and an expanding display width. For unknown totals use elapsed time and the step index. A cursor and outline indicate the current step. Earlier intervals fade. The chart and interval list retain direct selection.

The profile uses seven power zones. The inclusive upper limits default to 55, 75, 90, 105, 120 and 150 percent of cycling FTP, rounded down to whole watts. Change the six ascending percentages in **Settings → Profile & zones** or restore the defaults. Without FTP, fixed watts remain usable with neutral colours.

### Changing the ride

Select a block, **Up next** or a row in **Interval list** to inspect a step. Zoom the selection, follow the current interval or restore the full profile. Toggle power, heart rate, cadence and FTP on the graph. Gaps in measurements stay blank. The live cursor stays on the current effort when selecting a different block. **Jump** and **Ride again** intentionally move the ride position.

- Drag the power or duration handles or open **Edit** for precise values. Set start and end watts for a ramp, intensity, mode, time, target cadence range or unlimited time for a timed interval. Two zeros remove the cadence cue. The primary metrics and trainer keep using the committed settings until **Apply**. Closing cancels the draft.
- The ride keeps a temporary plan. Completed steps remain available for inspection. **Undo edit** reverses changes within the current interval. Restore a step or the current and upcoming workout from the original prescription. These controls never write to the saved workout. Changing global intensity preserves the displayed targets for earlier steps.
- **∞** beside the live clock takes effect immediately. The original countdown continues. At zero the timer shows extra elapsed time and the current target continues, including a ramp's final watts. Tap again before zero to cancel or after zero to advance. **Next** also advances. Open laps advance directly. While an extension is possible the time left is open.
- Optional automatic extension adds five minutes at a time to the last cool-down while positive power stays fresh. A zero or three seconds without fresh power ends an automatic extension. Manual **∞** takes priority. Paused time is excluded. Ending after the full final interval counts as complete unless a timed step was skipped or another prescribed step was missed.
- Ride settings persist the 1, 2, 5 or 10 percent adjustment step, workout intensity, raw or 1, 3 or 5 second display averaging, tones and automatic extension in this browser. The recorder and control logic use unsmoothed values. Keyboard shortcuts include Space for start or pause, square brackets for previous and next, I for unlimited, E for ERG or Slope, F for full screen, plus and minus for adjustment and zero for reset.

### Additional trainer modes

**Resistance** uses 5–80 percent of the device's reported resistance range. Both the advertised control bit and a usable range are required. The transport maps the percentage to a device level, rounds to its increment and sends the existing resistance command.

**HR+** is an explicit per-interval ERG option. Select a target of 90–180 bpm, adjustable in five-beat steps. The initial request is 100 W. After about 20 seconds of sustained readings, the controller compares mean heart rate with the target. It ignores differences under three beats and changes by at most 6 W per evaluation within 60–350 W and the trainer range. Missing heart rate or pedalling, lost control, pause and rejected writes suspend adjustments and clear the observation window. The display reports the hold. The rider can switch modes or pause immediately. HR+ requires power control supporting the initial request. Physical trainer response and the suitability of these limits require hardware validation.

### Optional heart rate

**Connect HR** pairs a broadcasting watch or strap via Bluetooth Heart Rate Service (0x180D). Notifications on 0x2A37 support 8-bit and little-endian 16-bit BPM. Missing skin contact, invalid readings and data at least five seconds old cannot supply the live display. Fresh sensor data takes priority over new FTMS heart-rate samples. The display names the source and uses the existing cycling BPM bounds for the zone. With no bounds it shows BPM alone.

Sensor loss clears its value and triggers retries after 1, 2, 4 and 8 seconds. **Disconnect HR** cancels retries. The trainer and clock continue independently.

### Starting the ride

With a trainer connected, **Start ride** and **Resume** set the current resistance and prompt the rider to pedal. Elapsed time, the interval countdown, ramps and audio cues wait for the first new instantaneous reading above 0 W after each press. The clock runs from the timestamp of that reading. Later zero readings leave it running. Without a connected trainer, **Start timer** and **Resume** take effect immediately.

The trainer button in the header shows **Disconnect** and the paired device name, or just the Bluetooth icon on small screens. **Disconnect** pauses the timer. Reconnecting and pedaling leave the session paused until the rider selects **Resume** and produces fresh power. Pauses and waits preserve the original start time, measurements and interval position. Only active time counts toward the saved duration.

### FTMS protocol and safety behavior

- Connects via `navigator.bluetooth.requestDevice({ filters: [{ services: [0x1826] }], optionalServices: [0x1818] })`.
- Reads `0x2ACC` (Fitness Machine Feature), `0x2AD8` (Supported Power Range), and optional `0x2AD6` (Supported Resistance Range) to clamp ERG watts to trainer limits and detect simulation vs. resistance fallback.
- Subscribes to `0x2AD9` (Fitness Machine Control Point) indications **before** sending `0x00` (Request Control) and waiting for `[0x80, 0x00, 0x01]`, followed by `0x07` (Start/Resume) and `[0x80, 0x07, 0x01]`.
- Serializes all GATT writes single-flight with latest-wins coalescing for target updates (`0x05` Set Target Power, `0x11` Set Indoor Bike Simulation, fallback `0x04` Set Target Resistance as `SINT16` LE) and a 2.5 s per-write timeout that invalidates an unresponsive GATT session rather than overlapping writes.
- Parses `0x2AD2` (Indoor Bike Data, respecting inverted Bit 0 `More Data`, `0.5 rpm` cadence, `int16` power, 5-byte Expended Energy skip, and optional passive `uint8` HR in Bit 9), with optional `0x1818` / `0x2A63` Cycling Power Service fallback when `0x2AD2` omits power or cadence.
- Watches `0x2ADA` (Fitness Machine Status) for `0xFF` (Control Permission Lost) and surfaces a **Reclaim control** button.
- Releases flywheel load (`0x11` at `0.0%` grade, or `SINT16` resistance `0` / `0x08 0x02` pause fallback with automatic `0x07` Start/Resume before the next active target) whenever the rider pauses, finishes, switches workout (including unloadable workouts), disconnects, or navigates away from `/trainer` within the app; only confirms load release in the UI after trainer acknowledgement (offering **Retry release** on failure). Also triggers best-effort `pagehide` release/disconnect on tab close, though browsers may cancel async BLE writes on a hard tab close or crash (pausing or clicking **Disconnect** first is recommended).
- Uses wall-clock elapsed deltas (`Date.now()`) driven by a 250 ms foreground timer plus live BLE telemetry ticks and immediate `visibilitychange` catch-up (keeping `/trainer` in the foreground is still best for sub-second ramps), 3-second rolling power smoothing, Screen Wake Lock (`navigator.wakeLock`), muteable Web Audio 3-2-1 countdown tones, a `beforeunload` confirmation during active rides, and automatic pause + exponential-backoff reconnect (`1s, 2s, 4s, 8s`) that exits cleanly to **Connect trainer** with an error notice if all 4 attempts fail.
- Connecting, pedaling and pausing require no recording requests. Ending the ride releases the load independently of the save request.

### Saving and recovery

Once a ride starts, Trainer keeps its original workout revision, targets and FTP while waiting for power, riding, paused and reviewing the summary. A background workspace refresh leaves the controls and recording intact even if another tab changes or deletes the workout. After a reset, Trainer loads the current prescription. Closing or reloading the browser tab can still lose an unfinished ride.

The summary distinguishes planned, elapsed and extension time, completed and modified steps, percentage, power, heart rate, cadence and time in zones. Normalized power requires at least 30 continuous sampled seconds with complete coverage. The activity metrics, the heart-rate series and the ride's watts second by second persist; the remaining graph and summary data stay in this tab.

The recorded watts are saved as a [power recording](../decisions/062-recorded-power-streams.md) beside the ride, which is what [cycling race pacing](cycling-race-pacing.md) fits a critical power on. Trainer is the first and so far only part of the application that writes one. An indoor ride carries no route, so it can tell pacing what the rider can hold but can never be replayed against a course. A ride recorded in a browser tab opened before this version saves as it always did, without its watts; reload the tab to record them. Once a ride is saved, its summary can show matching watch imports using the same review actions as Activities.

A completed ride with positive elapsed time saves automatically. Select **Finish** beside the flag at the bottom right and confirm to log an early stop as partial. Edit the reason from the linked workout. The last open lap can end normally with **Next**. Quick sessions and undated plan workouts normally create standalone activities. Creating a new completion requires an unchanged scheduled cycling workout. If Garmin has already supplied the completion, a unique matching Trainer save can [join that ride automatically](activity-summary.md#automatic-linking-and-undo). Undo keeps Garmin and the athlete’s log. A conflict leaves the activity available separately. Switching the session selector closes the previous ride before loading the new one. Reset discards a ride after confirmation. A paused or waiting ride has no automatic completion.

Only finished, unacknowledged rides enter the browser's IndexedDB queue. A successful response removes the copy. A network failure triggers retry on reconnection, during the session, or when the signed-in workspace reopens on the same origin with Trainer enabled. **Retry sync** requests another attempt. If local storage fails, keep the tab open for in-memory retry. Clearing site data removes pending rides. The public demo never queues or saves a ride.

The owner can review [possible duplicates](activity-summary.md#trainer-and-watch-recordings) in Activities.

### Upgrading Trainer

Follow the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) or [local update](../development.md#updating-a-local-checkout) with a verified backup. For a source installation, rebuild and run `pnpm db:migrate` to apply Activity Records migrations [007](../../plugins/activity-records/migrations/007-trainer.sql), [008](../../plugins/activity-records/migrations/008-automatic-ride-links.sql) and [010](../../plugins/activity-records/migrations/010-power.sql) and refresh the coordinated plugin composition. Migration 008 preserves the first source for automatic linking and Undo. Migration 010 adds the power store a recorded ride writes its watts to; rides saved before it stay as they were, without watts. Restart web and worker together and reload open tabs. This step also applies when Trainer is disabled.

## Acceptance scenarios

| Prescription or action | Observable result |
| --- | --- |
| Plugin disabled (default) or omitted from composition | `/trainer` shows unavailable, **Trainer** nav is absent, and **Ride on trainer** is hidden in inspectors; omitted build rejects activation with `404` |
| Enabled live on Plugins | Plugins row shows Chromium browser guidance and **Open Smart trainer**; `/trainer` and **Ride on trainer** appear immediately without rebuild/restart |
| Cycling workout with `180–220 W` band and `240 W` fixed block, no FTP set | Loads without FTP; band starts **ERG-first** at `200 W` midpoint (`0x05`) with a 1-tap switch to **Slope · Virtual Grade** (`+0.5%`, `0x11`, plus `±0.5%`/`±1%` and virtual resistance presets) and persisted **Zwift Cog / ERG-first** toggle |
| `% FTP` or ramp workout with profile FTP missing | Displays actionable issue linking to **Settings → Profile & zones** and offers **Switch to Quick ERG / Slope** |
| Connect FTMS trainer (KICKR CORE mock) | Enables `0x2AD9` indications before `0x00` Request Control and `0x07` Start/Resume; clamps target power to `0x2AD8` range; renders live 3 s power, cadence, and passive `0x2AD2` HR |
| Start a connected ride with earlier watts on screen, then receive cadence alone or 0 W | The timer stays at the full first interval or zero elapsed until a new positive power sample arrives. Time spent waiting is excluded. |
| Pause while waiting, then pedal | The ride stays paused and releases the load. Resume waits for a new positive reading. |
| Pause during an interval, then select **Resume** with a trainer connected | The timer holds its position through cadence alone and 0 W. New positive power restarts the clock. Both efforts contribute to the recording. |
| Select **Finish** while waiting to resume a ride with time already recorded | Confirmation saves the active time and measurements up to the pause. |
| Select **Disconnect** while waiting or riding, then reconnect | The cockpit shows **Paused · timer stopped** while disconnected. Time spent offline is excluded. Power received before **Resume** cannot restart the ride. |
| The browser fires `pagehide` during a ride | If the Bluetooth disconnect completes while the page is still mounted, the timer pauses even though the rider never clicked **Disconnect**. |
| Live ride adjustments (`+5%` bias, Slope bailout, skip, pause, control lost, BLE drop) | Coalesced GATT writes update target accurately; `0xFF` offers **Reclaim control**; Pause releases load (`0x11` `0.0%`); BLE drop auto-pauses and attempts reconnect; zero `/api/` writes occur |
| Quick ERG / Slope mode | Runs directly on `/trainer` without selecting a workout; `±10 W`, `±5 W`, and `±0.5%` update FTMS commands live |
| Unsupported browser (`navigator.bluetooth` absent) | Shows Chromium browser guidance banner, disables **Connect trainer**, and keeps read-only workout preview usable |
| Rest day or non-cycling workout | **Ride on trainer** is absent from the workout inspector |
| Five timed steps including two ramps and a recovery | The profile shows five proportional blocks, a moving cursor and the next step. Muting leaves the countdown visible. |
| A paired watch stops sending | The ride continues with new FTMS readings or a blank value. Reconnection does not resume a paused trainer. |
| Finish early while the server is unreachable | The stored ride can sync after a reload and creates one partial completion. |
| Delete the workout in another tab while waiting for power, riding or paused | The original ride can still finish and save separately with its elapsed time and samples. |
| Select a future step, drag its power, change cadence and undo | No command for the future step reaches the trainer. The plan stays unchanged. |
| Hold a 12-minute workout for 10 extra seconds and another 20 at its end | The submitted ride lasts 750 seconds and is complete. |
| Choose a supported 35 percent resistance | The trainer receives the corresponding level, independently of virtual grade. |
| Lose fresh heart rate or power during HR+ | Automatic adjustments stop. Recovery requires a fresh observation window. |
| Finish with no sensor | The activity has no fabricated BPM or recorded time in zones. |
| Finish a ride whose trainer reported watts | The ride's watts are saved beside it as a power recording with its mean-maximal table, and count towards the rides [cycling race pacing](cycling-race-pacing.md) needs |
| Finish a ride with one watt reading or none | No power recording is stored, because a single reading says nothing about what the rider can hold |
| Finish a ride in a tab opened before this version | The ride still saves, with its metrics and heart series and without a power recording |
| An importer retracts an activity that carries a power recording | The recording goes with it, stream and derived table together, so no plan is fitted on a ride that no longer exists |
| A trainer reports one watt reading far above the accepted range | That second is a gap in the stored recording, the average power ignores it, and the ride saves normally, with its heart series and summary intact |
| A ride saved by the previous version is retried from the offline queue after an upgrade | The stored result is returned and the ride leaves the queue, rather than a conflict that would strand it |

## Contracts and constraints

[Activity Records operations](../../packages/contracts/src/trainer.ts) are private to the owner. A retry reuses the same idempotency key and payload. The heart and power series use offsets on the active clock. Capture at most one valid reading per second each and thin each series at 18,000 readings to bound transfer size; the gap the thinned readings sit at becomes the stored recording's sample interval, so a thinned ride is not stored as one with a dropout every other second. A watt reading above what the power store accepts is left out of the series as a gap rather than clamped, because FTMS reports a signed 16-bit value and one spike must not cost the whole ride. It is left out of the average too: a pacing plan replays a past course at the stored average, so a single spike in that figure would be read as an hour the rider held. A ride submitted without a power series is accepted, so a tab opened before this version can still save, and such a ride is fingerprinted for idempotency exactly as it was before this version, so a queued ride that committed across an upgrade is answered with its stored result instead of a conflict. The activity exposes average power and sampled mean and peak heart rate. Its detail view reads the series on demand and calculates cycling zone time for sampled seconds only. No raw series is included in workspace or agent history.

## Observed implementation

The [personal plugin](../../personal-plugins/trainer-control) owns the FTMS binary codec (`ftms.ts`), self-contained workout timeline expander (`timeline.ts`), serialized Web Bluetooth transport (`transport.ts`), pure wall-clock session engine (`engine.ts`), Web Audio countdown synthesizer (`audio.ts`), and responsive light/dark cockpit + slots (`client.tsx`, `trainer.css`). It depends only on public workspace contracts (`@athlete-panel/contracts`), shared UI primitives (`@athlete-panel/ui`), Training's public date and zone helpers, and the Activity Records [client service](../../plugins/activity-records/trainer-sync.tsx).

The [session engine](../../personal-plugins/trainer-control/engine.ts) applies the same power rule to starting and resuming saved workouts and Quick ERG / Slope. The [recorder](../../personal-plugins/trainer-control/recording.ts) keeps the ride across waits. The [transport](../../personal-plugins/trainer-control/transport.ts) distinguishes each new power sample from the values retained for display across partial notifications. Both Indoor Bike Data and the Cycling Power fallback can trigger the start.

Verification distinguishes automated checks from live hardware checks:

- **Automated unit tests ([`tests/unit/trainer-control.test.ts`](../../tests/unit/trainer-control.test.ts)):** Verify FTMS packet encoding/decoding (including KICKR CORE `0x2AD2` inverted bit 0, 5-byte expended energy, and `0x2AD8` clamping), single-flight coalescing GATT queue behavior, indication-before-control handshake ordering, timeline expansion, and session engine state transitions.
- **Automated browser E2E tests ([`tests/e2e/trainer-control.spec.ts`](../../tests/e2e/trainer-control.spec.ts)):** Verify live activation, Calendar and undated Training plan launch, Quick ERG mode, mocked KICKR CORE FTMS control/telemetry/bias/bailout/control-lost/pause-release/disconnect-reconnect without writes during the ride, end-of-ride saving and recovery, unsupported-browser fallback, and zero horizontal overflow on desktop and mobile in both light and dark themes.
- [Hybrid ride tests](../../tests/unit/trainer-hybrid.test.ts) exercise [interval editing and feedback](../../personal-plugins/trainer-control/intervals.ts), extensions and summaries. The [cockpit](../../personal-plugins/trainer-control/ride-cockpit.tsx) connects the [profile](../../personal-plugins/trainer-control/ride-graph.tsx) and [editor and summary](../../personal-plugins/trainer-control/ride-panels.tsx) to the ride engine.
- [Heart-rate and recording tests](../../tests/unit/trainer-ride.test.ts) exercise parsing, reconnects and sampling. [Database tests](../../tests/integration/trainer-ride.test.ts) exercise retry, completion and watch matching.
- **Manual hardware verification (separate owner check):** Real BLE pairing, ANT+ head-unit coexistence, and erg/slope feel on a physical Wahoo KICKR CORE over HTTPS remain to be confirmed by the athlete on their target Chromium device.
