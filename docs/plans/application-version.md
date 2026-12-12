# Running application version verification

The owner approved the [feature specification](../features/application-version.md) on 2026-12-11. Verification uses isolated synthetic data. No production deployment is part of this task.

| Check | Result |
| --- | --- |
| Generated artifacts and repository checks | Regeneration and the full check passed, including type checks, 1,685 unit tests and documentation validation. One process-lifecycle test encountered a permission error on the first run, then passed both in isolation and in the full rerun. |
| Database integration | All 541 tests passed against disposable PostgreSQL 17. |
| Production build and browser | The standalone build passed. Eight Chromium tests passed on desktop and phone in both themes. They covered both status-panel locations, the legacy fallback, and planning and logging a workout. Reviewed the screenshots for readability and wrapping. |
| Development server | An authenticated read returned the full source fingerprint captured at startup. The same fingerprint remained visible after Next generated a development file. An anonymous read returned 401 and health omitted the identity. |
| Docker source build | The standalone response over HTTPS matched the packaged version and source digest before and after restart. The release rehearsal also completed its backup and restore checks. |
| Docker release-commit build | A second image built with a synthetic 40-character commit reported that exact commit in the authenticated response, matching its packaged metadata before and after restart. Its full release rehearsal passed. Neither image was published. |
| Demo release selection | All 16 demo release tests passed, including the verified commit passed to the staging build. No live demo deployment was performed. |

## Settings list and App status

On 2026-12-11 the owner selected the Settings list mockup and the label **App status**. The Settings list, its detail page and the existing Plugins panel were verified with synthetic data.

| Check | Result |
| --- | --- |
| Local preview | Signed in to the standalone web server with its worker running. Confirmed the version in the list, the live heartbeat in App status, the desktop sidebar, and return navigation on a phone. Screenshots showed no horizontal overflow. |
| Browser tests | All 50 focused Chromium cases passed across desktop and phone. They covered both themes, keyboard activation, browser history, missing version information, worker and backup warnings, existing Settings shortcuts, and planning and logging a workout. |
| Build and data | Generation and the standalone build passed. All 541 integration tests passed against disposable PostgreSQL. No migration or external deployment was needed. |
| Repository and access checks | The full repository check passed with 1,685 unit tests. An intermittent process-group permission error in the local setup test cleared on isolated and full reruns. The running preview returned HTTP 401 for a signed-out workspace request and its public health response contained no version details. |

### Finish setup in Settings

On 2026-12-11 the owner requested a temporary **Finish setup** row above **Athlete profile**. The first implementation used the saved onboarding state to show the row, resume the last saved step and hide the row after completion. The previous prompt inside Athlete profile was removed.

The standalone build and repository checks passed, including 1,685 unit tests. All 11 onboarding integration tests and 16 focused browser cases passed across desktop and phone. Two browser cases needed their profile-field check to open **Athlete profile** from the list and passed on rerun. Checks included keyboard activation, both themes, deferral, completion after reload, and workout planning and logging. The running local preview retained its unfinished synthetic setup. Completion was exercised on separate test storage.

The owner then chose the original **Welcome setup** presentation above the three Settings links. The outlined **Finish setup** button reopens the saved step. The entire prompt disappears when setup is complete. The rebuilt local preview retained its unfinished synthetic state. The prompt and button were checked on desktop and phone in both themes. The standalone build, repository checks and all eight focused browser cases passed.

### Settings navigation during a failed workspace read

The first PR verification run exposed seven browser scenarios on desktop and phone. The profile scenarios now open **Athlete profile** from the list. The race nutrition tests check the link in the section where each action appears. Settings links use workspace navigation so the last loaded calendar dates and pending retry remain available while editing the profile. A focused run against an isolated standalone build passed all 22 browser cases, including all seven previously failing scenarios on both screen sizes.

### Review follow-up

The owner chose **Start setup** for an owner who has never started the wizard and **Finish setup** when there is progress to resume. Browser tests confirmed that existing owners do not get an automatic dialog, the label changes after deferral, and the prompt disappears on completion. Two recovery-help tests covered a workspace with no `lastBackup` entry and one with a recorded successful backup. Each checked that only the applicable guidance appeared. The standalone build, repository checks (1,757 unit tests), and all 18 focused desktop and phone browser cases passed with synthetic data.

### Repeated builds and optional Settings

On 2026-12-12, a production build in a clean checkout without Git metadata changed the generated route imports in `next-env.d.ts`. Generating route types before compilation fixed the mismatch. Two consecutive production builds embedded the same full fingerprint, equal to the digest of the completed source tree. The build configuration also loaded from the repository root.

All 686 database integration tests and 36 focused desktop and phone browser cases passed with synthetic data. The checks covered keyboard focus and history, automatic recovery after the first Plugins request failed, missing profile shortcuts, both themes, and workout planning and logging. The Garmin UI test covered an enabled, disabled and omitted Athlete plugin.

### Settings review fixes

On 2026-12-12, browser tests reproduced three problems on the previous build. A note editor reopened over Activity sources after browser Back, a direct link to App status did not retry a failed first load, and long text pushed the Settings arrows offscreen.

The production build, repository checks (2,107 unit tests) and 686 integration tests passed. All eight focused desktop and phone regression cases passed after the fixes. The tests cover browser Back, first-load recovery and the next 30-second refresh on both status pages, and a 255-character name and long prerelease version at 320px. The refresh test isolates the status request from the offline calendar’s separate date range. All data was synthetic.

The 56-case browser run passed. Reviewing the screenshots revealed that the same long name could still push the theme button out of the desktop sidebar and phone menu. A check on both layouts reproduced this overflow. The navigation now shortens the name while the Settings row keeps the full text.
