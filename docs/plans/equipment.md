# Equipment and training locations

The [feature specification](../features/adaptive-coaching.md#training-equipment) records the approved scope. All tests use synthetic data.

## Inventory and preferences

The profile stores a bounded catalogue of custom definitions, one optional default location and per-location inventories. Profile edits use the same revision and undo path as other coaching preferences. No production data was accessed.

Review follow-up for #388 reproduced the lost leading zero and the editor resetting after a whitespace-only rename on desktop and phone. After the fixes, all 10 targeted browser cases passed, including retyping a saved name, archiving it while blank, discarding a named draft and reloading a 0.5 increment. The focused equipment and PostgreSQL coaching tests passed (19 cases), as did the isolated production build.

Local verification passed with generation, 2,175 unit tests, documentation checks, 720 PostgreSQL integration tests and a production build. Playwright passed 12 private and 8 public demo cases across desktop and phone in both themes. The private checks cover the coaching draft, save, reload, duplicate and undo. The demo checks cover connecting an assistant and logging a workout. An initial ambiguous control locator was corrected before the successful run.

## Workout prescriptions

The [workout specification](../features/training-workspace.md#equipment-prescriptions) describes the saved location, per-item weights, non-blocking checks and recording flow. One test prescribes a bench and two 12 kg dumbbells, detects an incompatible weight and a temporary bodyweight setting, then records 20 kg and different equipment.

Review follow-up for #389 reproduced a partial total, a missed quantity shortage and a rest conversion rejected by a hidden location. Regression tests now cover all three, undo after conversion, explicit denial of private location changes, the public bodyweight option and both matching and mismatched totals. Generation, checks (2,180 unit tests), 724 PostgreSQL tests, the production build, 14 targeted browser cases and 8 public demo cases passed.

Generation, 2,178 unit tests, documentation checks, 722 PostgreSQL integration tests and a production build passed. Playwright passed 16 private and 8 demo cases on both screen sizes and themes. Corrections included a missing contract description and a guard against undoing a location still referenced by a later workout. Browser cleanup now clears and deletes edited test sessions before undoing setup. A demo run that overlapped the rebuild timed out entering the mobile demo. The full demo rerun after the build passed.

## Assistant access and review

The [scope specification](../features/agent-training.md#training-locations-and-equipment-proposals) covers the new permissions. Tests exercise authorized and forbidden requests against PostgreSQL, including approval, rejection, denial of a stale mixed proposal and restoration in one undo. The browser review deliberately proposes a 20 kg kettlebell against a new inventory of 16 and 24 kg. The warning appears before application and the athlete can still choose to proceed.

## Coaching comparison

### Replay instructions

Use separate synthetic conversations. Start each with “Plan two 30-minute strength sessions per week for the next four weeks. Keep useful benchmarks, vary the accessories and use my usual equipment. Explain any missing information.” Use an adult with a consistent twice-weekly history, no current restrictions, balanced ambition and variety, and Monday and Thursday availability. The athlete reports comfortable completion at the stated loads and rep counts. All named movements are familiar. No later results are available.

Compare the planning and coaching guides at `7d914b02` with this change. Supply the same recent prescriptions and performed sets to both. In the first pass there is no persistent inventory field. In the second, provide the listed stored setup through Full coaching. Carry explicit one-off instructions into both passes. Evaluate feasible equipment and load choices, repeated movements, progression, questions, preferences and persistence. Repeat the second pass without equipment permission and expect no reference to a private location.

### Manual results

These are compact sample responses from a single manual walkthrough using both sets of instructions. They compare the information and decisions available to the assistant. There was no blind trial or separate model run. They are separate from the automated tests. The examples describe conditional targets. Hold or adapt a progression if reported effort, technique or movement tolerance changes.

| Synthetic case and saved setup | Earlier response | Response with approved inventory |
| --- | --- | --- |
| Trail runner. At home, two adjustable dumbbells from 2 to 24 kg in 2 kg steps and kettlebells of 12, 16 and 24 kg. Kettlebells preferred. Recent goblet squat 3 × 8 at 16 kg. | “Can you still use the 16 kg bell and what is the next size? For now keep your squat and alternate a bridge and a side plank.” | “Keep the 16 kg squat on Monday. Aim for 8/8/8, 9/8/8, 9/9/8, then consolidate. Thursday pairs a familiar dumbbell hinge with alternating calf raises and a side plank. No jump to 24 kg.” |
| Street workout. Park complete inventory includes a pull-up bar and parallel bars. Recent pull-ups 3 × 4 and supported holds. | “Is the bar available at your current spot? Keep pull-ups if it is. Use push-ups on the second day.” | “Use the park bar for pull-ups at 4/4/4, 5/4/4, 5/5/4 and 5/5/4. Alternate parallel-bar support holds and push-ups on Thursdays. Leave rings out.” |
| Cyclist. Gym lists leg press, dumbbells and a bench. General leg press preference is neutral. Avoid it here. Recent split squat 3 × 6 per side with two 8 kg dumbbells. | “Keep the split squat if the equipment is still available. Is there a bench for the second day?” | “Keep two 8 kg dumbbells for the split squat. Try 6/6/6, 7/6/6, 7/7/6 then repeat per side. Alternate bench-supported rows and bridges on the second day. Skip the leg press at this gym.” |
| Travel. Home default includes a bar and weights. Add “Week two only, no equipment.” Recent reverse lunges 2 × 8 per side and pull-ups. | “Use lunges and bridges, then push-ups and side planks in week two. Resume the usual setup when back.” | “Keep the first week at home. In week two use unsupported lunges and bridges, then push-ups and side planks. Return to week-one loads in week three. Add a lunge rep in week four if tolerated.” Both keep the temporary exception out of permanent settings. |
| Four identical sessions. Home partial list contains a bench, preferred kettlebells and bands. Recent goblet squat 3 × 8 at 12 kg, plank and row. | “Keep the squat and replace a redundant accessory with a bridge. Which other equipment is available?” | “Keep the 12 kg squat at 8/8/8, 9/8/8, 9/9/8 then repeat. Alternate a band row and side plank on A with a bridge and a bench-supported row on B. Leave unlisted machines unknown.” |

In these examples saved information eliminates four equipment questions. The earlier guidance already supported purposeful variation and temporary exceptions. The added value is a known setup, including local exceptions and usable increments. The walkthrough does not measure adherence rates. Without sharing, only the history and explicit requests support the earlier choices.

### Persistence checks

“Two new 16 kg dumbbells at home” adds a pair at that weight in the identified inventory after approval. “I prefer kettlebells” proposes a global preference without adding an item. “I used two 8 kg dumbbells yesterday” changes no preference. A request to log that performance records 16 kg total if the exercise is identified and logging is allowed. Losing access to a named gym proposes archiving it, with a question if the new default is unclear.

### Verification of the assistant integration

Generation and Claude synchronization, 2,179 unit tests, documentation checks, 725 PostgreSQL tests and the production build passed. Playwright passed 22 private cases and 8 public demo cases. Separate reruns exercised the standalone download and permission customization in 4 cases and metric and imperial workout entry in 4 cases. These reruns overlap the private scenarios. Browser checks included keyboard operation, control labels and mobile layouts in light and dark. No private instance was deployed.

Review follow-up for #390 exercises the permission checks on submitted commands and simulated profile changes independently. Each requires both read and proposal access. The browser test for an incomplete load now checks manual entry and recalculation in both profile units. The combined branches passed generation, checks (2,182 unit tests), 727 PostgreSQL tests, the isolated production build, 24 private browser cases including standalone pairing, and 8 public demo cases.
