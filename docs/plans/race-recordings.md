# Race recording implementation record

Work for [#449](https://github.com/bidulelabs/athlete-panel/issues/449) covers [race matching](../features/race-matching.md), [agent use](../ai-agents.md#match-past-races) and the [proposed storage decision](../decisions/051-race-recordings.md). The change uses the existing record and asset stores. The coordinated plugin and contract versions are listed in the [upgrade procedure](../development.md#race-recording-upgrade).

## Local verification

Runs on 2026-12-21 used synthetic data on an isolated local database, an independent browser test instance, a mock Garmin reader and a stored Apple Health route. The legacy fixture creates a course, plan and review without a recording decision. No private instance or live provider account was used.

- Repository checks covered generated contracts and skill adapters, plugin dependencies, type checking, unit tests and documentation.
- Integration checks included the morning and evening races, a warm-up, tied activities, manual completions, scope rejection, rollback, undo and revocation while Garmin retrieval is in flight.
- The production build supplied the standalone CLI and web application to Chromium. Desktop and phone checks in light and dark themes exercised a failed search and retry, keyboard choice, GPX upload, pairing with no future planning access, proposal preflight and submission, owner review, application and decision lookup.
- An early rerun exposed a missing provider field on a recording created by the initial development build. The parser now accepts an unknown provider on that older record. The previously seeded workspace reopened successfully.

The PR records the final check counts. The verification scope excludes live provider behavior, a production restore, deployment and real athlete data.
