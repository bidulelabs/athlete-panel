# Cycling ZWO export

Choose **Preview ride** or **Download ZWO** beside **Duplicate** in Calendar or Training plans, including undated plans. The preview lists elapsed times, targets and the cue on every segment. The workout editor shows corrections for incompatible fields while you edit.

Use timed cycling intervals with fixed watts, a watt band, a fixed percentage of FTP, or a directional percentage ramp. Each watt-based step requires the saved **Cycling FTP** in **Settings → Profile & zones**. Zwift applies its own FTP to the exported ratios. A watt band produces a rider-controlled free ride with the prescribed bounds in its cue. Percentage-only rides can export without a profile FTP.

One level of repeats can expand to 250 segments. Distance, lap-button, strength and non-power prescriptions need editing before export. [Full specification](../../docs/features/cycling-zwo-export.md) · [Import into Zwift](https://support.zwift.com/en_us/custom-workouts-ryGOTVEPs)

## Activation and rollback

The plugin ships bundled in the standard image with `activation: "live"`, disabled by default for new installations. Turn it on or off immediately in **Plugins** without rebuilding or restarting. When active, its Plugins row explains where to find **Preview ride** and **Download ZWO** and links directly to a saved cycling workout (or to Calendar and Training plans). Upgrading from an installation that ran a custom ZWO-enabled build carries the enabled state forward automatically, and an outstanding `v0.9.0` enable request can be applied immediately or withdrawn in **Plugins**. Disabling the plugin hides export controls and editor diagnostics while keeping saved power targets readable; pending agent proposals explicitly marked for Zwift wait until the plugin is turned back on. A build that omits the plugin from `instance/composition.json` removes it completely. A rollback to code predating the target types or marked proposals needs the matching pre-upgrade backup once those records exist.
