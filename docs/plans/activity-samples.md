# Individual activity samples and threshold tests

On 2026-12-28 the owner requested generic individual heart rate and GPS reads enabled by default and an Uphill Athlete field test skill. The [feature](../features/activity-samples.md) describes the scope and [decision](../decisions/activity-samples.md). Implementation extends the existing permissions and CLI, retains matched Apple hike and walk readings, and packages the skill for checkout and standalone use.

## Local verification

Used a disposable local PostgreSQL 17 cluster, synthetic fixtures and isolated loopback builds. The [test procedure](../development.md#verification) uses Compose by default. Docker did not respond here.

- The Apple import scenario confirmed a 4.29% change over a steady hour, continuation across pages and rejection of the old cursor after deletion of a reading.
- Independently exercised the skill with an interrupted drift test and a 45-minute sustained climb. The first yielded no threshold and the second used the whole marked effort. Clarified when supplied data suffices and when a result depends on the athlete confirming a maximal sustainable effort.
- Browser checks cover permission changes, profile selection, reset, the receipt, the download and an actual CLI read. The first run exposed an outdated guide allowlist in the test helper. The updated helper verifies the new download, its links and both published schemas.
- No live Apple data, deployment, external publication or remote CI.

## Results

- The production build and repository check passed, including type checks, import boundaries, both contract exports, six skill adapters, 3,246 unit tests and local documentation links. Lint reported warnings, including complexity in the sample reader, with no errors. The standalone skill validator passed.
- The full integration run passed 1,519 tests. After adding walking and hiking support and more race, date and expiry cases, the focused Apple, comparison, window and permission run passed 156 tests.
- All 20 selected desktop and mobile browser checks passed on the updated build, including the standalone download, connection controls, plan review and workout logging in both themes.
- A local review snapshot against `5710fd08` passed the gallery check for 24 synthetic screenshots across the approval and activity routes. The [approval recipe](https://github.com/bidulelabs/athlete-panel/blob/bfdf1bfae72e1fcd4d6bb7d9610c6be9cce024e9/docs/images/activity-samples/ui-review.json) uses the synthetic pending connection `00000563-0053-4000-8000-000000000006` labeled Training review. The [activity recipe](https://github.com/bidulelabs/athlete-panel/blob/bfdf1bfae72e1fcd4d6bb7d9610c6be9cce024e9/docs/images/recording-sample-source/ui-review.json) uses [the two synthetic climbs](../../tests/support/activity-comparisons.ts). Only recipes belong in Git.
