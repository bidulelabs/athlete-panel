# Race recording implementation record

Work for [#449](https://github.com/bidulelabs/athlete-panel/issues/449) covers [race matching](../features/race-matching.md), [agent use](../ai-agents.md#match-past-races) and the [proposed storage decision](../decisions/051-race-recordings.md). The change uses the existing record and asset stores. The coordinated plugin and contract versions are listed in the [upgrade procedure](../development.md#race-recording-upgrade).

## Local verification

Runs on 2026-12-21 used synthetic data on an isolated local database, an independent browser test instance, a mock Garmin reader and a stored Apple Health route. The legacy fixture creates a course, plan and review without a recording decision. No private instance or live provider account was used.

- Repository checks covered generated contracts and skill adapters, plugin dependencies, type checking, unit tests and documentation.
- Integration checks included the morning and evening races, a warm-up, tied activities, manual completions, scope rejection, rollback, undo and revocation while Garmin retrieval is in flight.
- The production build supplied the standalone CLI and web application to Chromium. Desktop and phone checks in light and dark themes exercised a failed search and retry, keyboard choice, GPX upload, pairing with no future planning access, proposal preflight and submission, owner review, application and decision lookup.
- An early rerun exposed a missing provider field on a recording created by the initial development build. The parser now accepts an unknown provider on that older record. The previously seeded workspace reopened successfully.

The PR records the final check counts. The verification scope excludes live provider behavior, a production restore, deployment and real athlete data.

## Confirmed Garmin imports

The follow-up to [PR #456](https://github.com/bidulelabs/athlete-panel/pull/456) replaces the earlier activity details request with Garmin's [documented original file download](https://github.com/garmin/connect-personal-api-python#downloading-activity-files). The owner requested downloads only for confirmed race recordings. Regular sync, matching searches and past effort proposals use local data for route decisions. Previously saved GPX files are retained.

- [Archive tests](../../tests/unit/garmin-route.test.ts) cover synthetic FIT and GPX originals, integrity, unsafe names, size checks and unsupported files. The [transport tests](../../tests/unit/garmin.test.ts) cover binary responses, 401 retry, 429 cooldown and rejection of the old endpoint.
- [Garmin integration](../../tests/integration/garmin.test.ts) exercised the real client against intercepted HTTP responses, including an uncached token, account-qualified activity ID, owner confirmation, normalized GPX, undo and reuse with imports paused. The fixture has 30 source points. The rendered route is resampled, so the test checks source point count and distance independently.
- [Matching integration](../../tests/integration/race-matching.test.ts) covers owner approval, grant revocation during retrieval, ordered downloads and rollback of both activity caches on a failed second track. [Past effort integration](../../tests/integration/agent-race-efforts.test.ts) covers local reuse and refusal to fetch missing tracks.
- Local verification passed 2,409 unit tests and 870 integration tests, the production build and the desktop and phone matching workflow in both themes. The PR reports the broader browser run. No live Garmin credentials, real records or production services were used.

## Follow-up verification for PR #456

- A [browser regression](../../tests/e2e/race-matching.spec.ts) reproduced the empty selector after linking from an open Review tab. The desktop rerun passed in light and dark themes for a first link, late upload, replacement, unlink and preservation of the saved review.
- [Recording tests](../../tests/integration/race-matching.test.ts) verified that creating, editing and undoing a review cannot claim another race's recording. A fixture with two older duplicate snapshots remained editable and could be repaired.
- The [Garmin worker test](../../tests/integration/garmin.test.ts) reproduced a missing track after a summary refresh without the GPS flag. The rerun confirmed one download in total after confirmation, undo, refresh, pause and reuse. [Agent past efforts](../../tests/integration/agent-race-efforts.test.ts) also reused the saved GPX without the flag.
- The production build and `pnpm check` passed, including 2,409 unit tests. The PR records the full integration and browser results for this revision.

The first CI run of the review fixes caught a race between a second workspace read and Playwright closing the page in a result-only review. Refreshing on a changed recording now leaves the tab mounted after saving. A sequence check discards stale responses. The [review suite](../../tests/e2e/race-review.spec.ts) waits for intercepted requests before closing each page. The affected case passed three consecutive runs each on desktop and phone against the production build.
