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
