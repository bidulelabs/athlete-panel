# Smart trainer control (`trainer-control`)

Control-only Web Bluetooth **FTMS (`0x1826`)** smart trainer controller for Athlete Panel, designed for the Wahoo KICKR CORE and standard FTMS trainers.

## Supported platforms

- **Supported:** Chrome, Edge, Brave, and Opera over HTTPS (or `localhost`) on **macOS, Windows, Linux, ChromeOS, and Android**.
- **Unsupported:** Safari (macOS/iOS), all iOS/iPadOS browsers, and Firefox do not expose Web Bluetooth. On those browsers, `/trainer` shows an informational notice and read-only workout preview.

## Control-only & ANT+ watch coexistence

This plugin intentionally does **not** record FIT files, write telemetry to PostgreSQL, or auto-log workout completion. Pair your Garmin watch/head unit via **ANT+** (or record on Apple Watch) while Athlete Panel controls trainer resistance over **Bluetooth FTMS** so your normal Garmin/Apple Health import remains the single source of truth with zero duplicate rides.

Close other Bluetooth trainer apps (Wahoo app, Zwift, TrainerRoad) before connecting so they do not hold exclusive FTMS control. If another app steals control (`0x2ADA` status `0xFF`), use **Reclaim control** on `/trainer`.

## Activation and rollback

- Bundled in `instance/composition.json` with `"enabled": false` and `"activation": "live"` (Host API `^1.9.0`).
- Toggle **Smart trainer control** on or off immediately from **Plugins** without rebuilding or restarting.
- Contains zero database migrations, server endpoints, or background jobs; disabling or removing it from a custom composition leaves no stored tables behind.

See the [feature specification](../../docs/features/trainer-control.md) for protocol details and acceptance scenarios.
