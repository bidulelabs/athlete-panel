# Cycling ZWO export

Choose **Preview ride** or **Download ZWO** beside **Duplicate** in Calendar or Training plans, including undated plans. The preview lists elapsed times, targets and the cue on every segment. The workout editor shows corrections for incompatible fields while you edit.

Use timed cycling intervals with fixed watts, a watt band, a fixed percentage of FTP, or a directional percentage ramp. Each watt-based step requires the saved **Cycling FTP** in **Settings → Profile & zones**. Zwift applies its own FTP to the exported ratios. A watt band produces a rider-controlled free ride with the prescribed bounds in its cue. Percentage-only rides can export without a profile FTP.

One level of repeats can expand to 250 segments. Distance, lap-button, strength and non-power prescriptions need editing before export. [Full specification](../../docs/features/cycling-zwo-export.md) · [Import into Zwift](https://support.zwift.com/en_us/custom-workouts-ryGOTVEPs)

## Activation and rollback

The plugin is pinned and disabled by default. Request enablement under **Plugins** and stage that change in the candidate checkout, or enable its reviewed composition entry there. Rebuild, run the usual migration step to record the installed composition, verify it, and restart using the [coordinated upgrade procedure](../../docs/development.md#coordinated-upgrades-and-plugin-activation). The same procedure with the entry disabled removes the action. Disabling the plugin keeps saved power targets readable. A rollback to code predating the target types or marked proposals needs the matching pre-upgrade backup once those records exist.
