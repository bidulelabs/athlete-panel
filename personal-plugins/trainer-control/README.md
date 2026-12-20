# Smart trainer control (`trainer-control`)

Ride a structured cycling workout or a Quick session with a Bluetooth FTMS trainer. Follow target watts, interval time, live power and the full workout profile. Set cycling FTP and optional custom zone boundaries in **Settings → Profile & zones**.

Use **∞** to hold a recovery past zero and tap it again to advance. Select a future block, then **Edit** and **Apply** to change its duration, target, cadence or mode for this ride. Ride settings include display averaging, intensity steps, automatic cool-down extension and keyboard shortcuts. See [supported control modes and limits](../../docs/features/trainer-control.md#additional-trainer-modes) before using HR+.

## Supported platforms

- **Supported:** Chrome, Edge, Brave, and Opera over HTTPS (or `localhost`) on **macOS, Windows, Linux, ChromeOS, and Android**.
- **Unsupported:** Safari (macOS/iOS), all iOS/iPadOS browsers, and Firefox do not expose Web Bluetooth. On those browsers, `/trainer` shows an informational notice and read-only workout preview.

## Resistance and recording

This plugin is **ERG-first** (watt-range blocks default to the ERG midpoint with a persisted **Zwift Cog / ERG-first** toggle), so single-speed **Zwift Cog** riders never need physical rear shifting. Switching to **Slope · Virtual Grade** reveals `±0.5%` / `±1%` steppers and 1-tap virtual resistance presets (`Easy 0%`, `Flat +1.5%`, `Tempo +3.5%`, `Climb +6%`).

With a trainer connected, pedal after **Start ride** or **Resume** to start the clock. The timer waits for a fresh reading above 0 W. The trainer button at the top lets you disconnect and pause the ride.

Use **Connect HR** for a watch broadcasting Bluetooth heart rate or a compatible chest strap. A lost heart-rate connection does not pause the ride. Finishing saves an activity and links an eligible scheduled workout. Use **Finish** beside the flag for a partial workout. The device retains a finished ride pending server confirmation. Reopen the private workspace in the same browser to sync.

If you also record on your watch, review possible duplicates in **Activities**. Confirm that the two recordings represent one ride to keep Trainer measurements and fill gaps from the import. Trainer does not create FIT files.

Close other Bluetooth trainer apps (Wahoo app, Zwift, TrainerRoad) before connecting so they do not hold exclusive FTMS control. If another app steals control (`0x2ADA` status `0xFF`), use **Reclaim control** on `/trainer`. Before closing the browser tab, pause or click **Disconnect** so the trainer confirms flywheel load release (hard tab closes or crashes can abort async BLE writes before `pagehide` finishes).

## Activation and rollback

- Bundled in `instance/composition.json` with `"enabled": false` and `"activation": "live"` (Host API `^1.9.0`).
- Toggle **Smart trainer control** on or off immediately from **Plugins** without rebuilding or restarting.
- Activity Records owns the database migration and recording operations. Disabling Trainer keeps saved activities and pauses pending uploads until reactivation.

See the [feature specification](../../docs/features/trainer-control.md) for protocol details and acceptance scenarios.
