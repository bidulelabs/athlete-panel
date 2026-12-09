# Smart trainer control (`trainer-control`)

Control-only Web Bluetooth **FTMS (`0x1826`)** smart trainer controller for Athlete Panel, designed for the Wahoo KICKR CORE and standard FTMS trainers.

## Supported platforms

- **Supported:** Chrome, Edge, Brave, and Opera over HTTPS (or `localhost`) on **macOS, Windows, Linux, ChromeOS, and Android**.
- **Unsupported:** Safari (macOS/iOS), all iOS/iPadOS browsers, and Firefox do not expose Web Bluetooth. On those browsers, `/trainer` shows an informational notice and read-only workout preview.

## Control-only, Zwift Cog & ANT+ watch coexistence

This plugin is **ERG-first** (watt-range blocks default to the ERG midpoint with a persisted **Zwift Cog / ERG-first** toggle), so single-speed **Zwift Cog** riders never need physical rear shifting. Switching to **Slope · Virtual Grade** reveals `±0.5%` / `±1%` steppers and 1-tap virtual resistance presets (`Easy 0%`, `Flat +1.5%`, `Tempo +3.5%`, `Climb +6%`).

This plugin intentionally does **not** record FIT files, write telemetry to PostgreSQL, or auto-log workout completion. Pair your Garmin watch/head unit via **ANT+** (or record on Apple Watch) while Athlete Panel controls trainer resistance over **Bluetooth FTMS** so your normal Garmin/Apple Health import remains the single source of truth with zero duplicate rides.

Close other Bluetooth trainer apps (Wahoo app, Zwift, TrainerRoad) before connecting so they do not hold exclusive FTMS control. If another app steals control (`0x2ADA` status `0xFF`), use **Reclaim control** on `/trainer`. Before closing the browser tab, pause or click **Disconnect** so the trainer confirms flywheel load release (hard tab closes or crashes can abort async BLE writes before `pagehide` finishes).

## Activation and rollback

- Bundled in `instance/composition.json` with `"enabled": false` and `"activation": "live"` (Host API `^1.9.0`).
- Toggle **Smart trainer control** on or off immediately from **Plugins** without rebuilding or restarting.
- Contains zero database migrations, server endpoints, or background jobs; disabling or removing it from a custom composition leaves no stored tables behind.

See the [feature specification](../../docs/features/trainer-control.md) for protocol details and acceptance scenarios.
