# Equipment and training locations

The [feature specification](../features/adaptive-coaching.md#training-equipment) records the approved scope. All tests use synthetic data.

## Inventory and preferences

The profile stores a bounded catalogue of custom definitions, one optional default location and per-location inventories. Profile edits use the same revision and undo path as other coaching preferences. No production data was accessed.

Local verification passed with generation, 2,175 unit tests, documentation checks, 720 PostgreSQL integration tests and a production build. Playwright passed 12 private and 8 public demo cases across desktop and phone in both themes. The private checks cover the coaching draft, save, reload, duplicate and undo. The demo checks cover connecting an assistant and logging a workout. An initial ambiguous control locator was corrected before the successful run.
