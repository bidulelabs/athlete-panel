# Cycling workout export for Zwift

## Purpose and scope

The owner can download one saved cycling prescription from the authenticated Calendar or Training plans inspector, including a workout in an undated plan. The optional personal source plugin ships bundled in the standard release, disabled by default, and supports instant live activation from **Plugins**. [Issue #119](https://github.com/bidulelabs/athlete-panel/issues/119) · [Issue #269](https://github.com/bidulelabs/athlete-panel/issues/269)

## Intended behavior

Approved for implementation. A fixed target programs a steady effort at the saved watts divided by the profile FTP. Zwift applies this fraction to its own FTP. A range programs a free ride for the prescribed duration. Its start cue gives both bounds as a percentage of the export FTP and in the original watts. The rider controls effort during that block. The inspector explains the conversion before download. [Zwift ERG behavior](https://support.zwift.com/en_us/erg-mode-in-workouts-SkQJC8OEH)

Every segment starts with its prescribed kind and full step instructions. Repeat children appear in order on every iteration, including the last recovery. Round cumulative boundaries to the nearest second, then take their differences. Every segment must retain at least one second and the rounded total must be a safe integer. The limit is 250 expanded blocks. Zwift documents that files over 64 KB are available only on the computer used for import. [Zwift custom workouts](https://support.zwift.com/en_us/custom-workouts-ryGOTVEPs)

Use the current cycling group and its valid subgroups. Use timed steps and at most one level of repeats. Watt targets have finite, positive, ordered bounds and require a saved FTP of 1–3,000 W. A fixed percentage of FTP or a ramp with explicit start and end percentages uses Zwift’s FTP directly. These targets accept positive, finite percentages above and below 100. Descending ramps retain their direction. Watts have no additional sport-specific ceiling. Mixed strength prescriptions, distance/lap endings, missing targets and non-power targets require editing before download. Text stays in UTF-8 XML, including the workout title, workout notes and each step note. Characters outside XML 1.0 are reported at their source. Completion and linked activity data stay in the workspace.

**Download ZWO** and **Preview ride** sit beside **Edit** and **Duplicate** in both inspectors. Preview shows elapsed time, duration-scaled blocks, shaded free-ride bands, ramp direction, and a keyboard-accessible list containing every cue. Download creates the file on click. Both use the same expanded prescription. The preview shows watt ranges as FTP percentages with at most one decimal place unless that would show zero or collapse the range. It keeps the original watts, notes and full-precision ratios. The exported cue retains its original precision. When active, the plugin's row in **Plugins** explains where to find **Preview ride** and **Download ZWO** and links directly to a saved cycling workout in the loaded calendar weeks (or to Calendar and Training plans when none is loaded).

The editor checks the current cycling draft while the plugin is active and places corrections beside the affected fields, including repeat children. **Change to time** focuses an empty duration. Incompatible cycling workouts can still be saved under ordinary Training rules. A proposal that explicitly marks a workout as required for Zwift must pass these checks before submission and again at review and application; disabling the plugin while such a proposal is pending blocks review/application cleanly and links to **Plugins** to re-enable it. [Agent proposal contract](agent-training.md#zwift-workout-proposals)

## Acceptance scenarios

| Prescription or action | Observable result |
| --- | --- |
| 300 s at 200 W, FTP 250 W | One 300 s steady block at 0.8 FTP |
| 180–220 W, FTP 250 W | Free ride with a 72–88% FTP / 180–220 W cue and the step note |
| Repeated work and recovery | Correct order, elapsed time and cues through the final recovery |
| Missing FTP or unsupported child | Profile settings link or numbered correction, with the entire download withheld |
| 180–220 W at 245 W FTP | Preview says 73.5–89.8% FTP. The XML cue retains 73.469388–89.795918% FTP |
| Percentage-only ride, profile FTP missing | 4 min at 85% exports a 240-second steady effort at 0.85 |
| 8-minute ramp from 75% to 50% | Preview and XML start at 0.75 FTP and end at 0.5 FTP |
| Zwift Tempo Trio | Eight segments over 25 minutes, including all three recoveries |
| Rest day, another sport or disabled plugin | The export action, editor diagnostics and Plugins guide are absent |
| Enabled live from Plugins | Plugins row explains where to find Preview ride and Download ZWO, links to a saved cycling workout (or Calendar and Training plans), and enables inspector, editor and agent checks immediately without rebuilding |
| Disabled while a Zwift-marked proposal is pending | Proposal review reports a conflict pointing to Plugins with an **Open Plugins** action; re-enabling restores readiness |
| Repeated download from either inspector | One safe `.zwo` per click, same saved prescription and profile |

## Observed implementation

The [personal plugin](../../personal-plugins/cycling-zwo-export) owns conversion, browser download and Plugins-row guidance. Its inspector reads the selected workout and profile from the public workspace. Under Host API `1.9.0`, it uses `activation: "live"`, so owners toggle it directly in **Plugins** on the standard release image without rebuilding or restarting. Upgrading from a custom ZWO-enabled build preserves the enabled state automatically; a build that omits the plugin from `instance/composition.json` removes it from **Plugins** and rejects activation with `404`. [Live workout actions decision](../decisions/035-live-workout-actions.md) · [Task record](../plans/cycling-zwo-export.md).

The synthetic 25-minute ride shows the watt band in the warm-up and all three recoveries. [Desktop preview in light mode](../images/cycling-zwo-export/preview-desktop-light.png) · [Phone preview in dark mode](../images/cycling-zwo-export/preview-phone-dark.png)
