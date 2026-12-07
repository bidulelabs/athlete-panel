# Cycling ZWO export implementation record

The owner approved the [issue #119 feature](../features/cycling-zwo-export.md), including free-ride cues for ranges and explicit expansion of repeats. Training and Athlete supply the saved prescription and FTP through the existing public inspector interface. The personal plugin and its pinned, disabled composition entry are ready for integration-owner review.

## Local verification, 5 December 2026

| Check | Default build | Enabled build |
| --- | --- | --- |
| `pnpm check` | Passed, 1,263 unit tests | Passed, 1,263 unit tests |
| `pnpm test:integration` on isolated PostgreSQL 17 | 464 passed | 464 passed |
| `pnpm build` | Web and worker passed | Web and worker passed |
| Chromium desktop and emulated phone | 2 passed, export hidden | 14 passed, both themes |

- The [converter and download tests](../../tests/unit/cycling-zwo-export.test.ts) cover parsed XML, cue order, range and fixed power, fractional durations, expansion limits, invalid prescriptions, Unicode, filenames, linked completion and object URL cleanup. The [registry test](../../tests/unit/registry-contributions.test.ts) exercises both composition choices.
- The [browser checks](../../tests/e2e/cycling-zwo-export.spec.ts) downloaded and compared actual files, including repeated keyboard downloads and an undated plan. The saved workouts, activities and profile matched before and after. The tests also exercised missing FTP, navigation to profile settings, invalid repeat children and hidden contributions. The enabled run included the existing create/edit/log/reload flow in both themes and viewports. Screenshots in `.runtime/zwo-review/` show the inspector and focused download button. Local check, build, integration and browser logs are in `.runtime/zwo/`.
- An early browser test used the workout title instead of the Calendar button’s accessible name. The corrected test uses `Open <title>`. The first enabled integration run used a build-only composition override. The backup and candidate lifecycle checks require the installed composition at its canonical path. Rerunning with the canonical enabled candidate passed. The shipping composition was restored to disabled.
- Documentation review covered the feature specification, plugin README, documentation index, Unreleased changelog and this record. The plugin uses the existing public inspector and deployment activation. It adds no persisted fields, migrations or shared visual conventions. [Activation and rollback](../../personal-plugins/cycling-zwo-export/README.md#activation-and-rollback)

## Zwift and deployment

The synthetic sample `.runtime/zwo/athlete-panel-zwo-sample.zwo` has six segments totaling 19 minutes at an export FTP of 250 W. The file includes a 72–88% free-ride cue, two 200 W efforts and both 120 W recoveries. A separate XML parser confirmed the segment count and time. **In-game import remains outstanding.** Zwift was installed, but Computer Use did not receive access to it. No private instance was deployed.

## Zwift authoring and proposal review, 5 December 2026

The shared analyzer now supplies the preview, XML, editor diagnostics and agent checks. Host API 1.8 adds the workout actions slot and the browser-safe validator entry. Training 2.20 owns the new target types. Agent Bridge 2.12 owns the optional proposal requirement and preflight. The matched manifests, public contracts, generated registry and schema reference are prepared together for integration review. There is no SQL migration. Once new targets or version 4 proposals have been saved, rolling back to code that cannot read them requires its matching backup.

- **Editor and export.** Browser tests exercise Calendar and undated Training plans in light and dark themes on desktop and phone. They check keyboard download, focus on return from preview, a distance-based repeat child corrected to a timed ramp, missing FTP recovery and unchanged workouts, activity links and profile after download. Zwift Tempo Trio has eight blocks totaling 25 minutes, with the third recovery at 21:00–23:00.
- **Agent proposals.** The integration suite checks read-only preflight, atomic rejection, immutable requirements, idempotency, disabled capability and changed FTP between review and approval. The browser test creates a marked proposal through the agent API and checks the owner’s readiness label.
- **Zwift client.** A synthetic 37-minute file with ten blocks was generated and validated as XML, then copied and byte-checked in the local Zwift custom-workout import directory. It includes a watt band, a steady percentage effort, ascending and descending ramps and all three recoveries. In-game rendering and playback remain unverified because native application control expired. The file is available locally at `.runtime/zwo/zwift-authoring-sample.zwo`.

### Final authoring verification

| Check | Default composition | Zwift enabled |
| --- | --- | --- |
| `pnpm check` | Passed, 1,266 unit tests | Passed, 1,266 unit tests |
| `pnpm test:integration` on isolated PostgreSQL 17 | 466 passed | 466 passed |
| `pnpm build` | Web and worker passed | Web and worker passed |
| Playwright, desktop and phone | 6 passed | 18 passed |

The enabled lifecycle suite used its canonical candidate composition. A browser assertion now waits for focus to return to **Preview ride** before activating **Download ZWO**. The shipping composition was restored to disabled. The enabled preview on port 3460 uses its own build and synthetic database. The local verification logs are in `.runtime/zwo/authoring-*.log`.

On the issue #119 review branch, Training uses 2.21 and the public contracts package uses 2.28 to follow the versions already on main. The merged interval editor retains fractional minutes as typed.

On 7 December 2026, the rebased branch passed 1,420 unit tests and 481 integration tests with the default composition. With Zwift enabled, all 27 focused proposal integration tests passed. The web and worker production builds passed in both compositions. Playwright passed 8 cases with the default composition and 20 with Zwift enabled, covering desktop and phone.

### PR #262 review follow-up

The merge with current main uses Agent Bridge 2.13 and public contracts 2.29. The review tests cover 15 repeats of 7.3 seconds (110 seconds after rounding), the exact lap-button field and correction inside a repeat, and both CLI proposal routes. In an isolated copy, removing the rounding compensation, lap-button check, preflight routing, Zwift error details, or 60-second proposal timeout each caused its corresponding test to fail.

The numeric contract still accepts positive finite percentages and requires a safe whole-second total. A remaining in-game check is to import a steady effort whose power ratio is written in scientific notation and inspect the target Zwift displays. XML validation alone cannot establish that importer behavior.
