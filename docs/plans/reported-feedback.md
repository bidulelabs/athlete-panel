# Reported feedback verification

[Issue #532 and approved examples](https://github.com/bidulelabs/athlete-panel/issues/532) · [Feature specification](../features/reported-feedback.md) · [Development checks](../development.md#verification)

On 2026-12-26 the production builds used disposable synthetic storage on loopback. The comparison build used main at `132aff54`. No deployment or private athlete data was involved.

- The repository check passed 2,893 unit tests, strict types, formatting, generated output, boundaries and documentation. Lint reported warnings.
- The serial integration suite passed 1,175 tests. An earlier run failed a race import rejection check. It passed in isolation and in the full rerun.
- Fourteen focused desktop and phone cases passed, covering both themes, keyboard input, retry after a failed race save, workout conflicts, permissions and standalone CLI approval. Another 34 cases passed for workout logs, linked measurements, strength, skipping and conflicts. The first visual inspection found a wrapped phone label. The corrected layout kept Breathing on one line.
- A touch-enabled Chromium walkthrough at 390 × 844 measured from opening each editor until save closed it. Editing a hard linked workout to record Legs and Heat took 238 ms. An easy workout took 123 ms with no feedback interaction. A manual finish with time, two ratings, Legs and Fueling took 266 ms. Reopening confirmed the answers and cancelling an alternative left the saved workout intact. These are automated local interaction times. Human reading and typing speed remain unmeasured.

The [PR review](https://github.com/bidulelabs/athlete-panel/pull/544#pullrequestreview-6513958465) prompted three synthetic regressions. On `25381be8` a stored manual link surfaced a race report even after the browser received Race analysis as disabled. A reduced history query offered a digest for incomplete evidence and a reordered factor list passed preflight as a change. The new browser test uses the same saved workout, link and race on both sides of the activation check. Integration tests exercise reduced reads, preservation of a digest when the grant already excludes linked reports, stale references and reordered answers.

## Integration with race comparisons and performed sets

After integrating main at `d33ceb2b`, `pnpm check` passed 2,917 unit tests. The 100 focused database cases included a shared workout and strength correction with separate permissions, a private explanation, Race analysis disabled and owner undo. Both split and comparison evidence were checked again at the final write. An initial test fixture tried to grant feedback changes without workout logging. The grant validator refused it, so the test uses a valid weights-only grant to exercise the log denial.

Across 54 desktop and phone cases, 52 passed on the first run. A Node warning mixed with CLI output in the two new blank-weight checks. Both passed on rerun using the CLI’s JSON output file. The owner and CLI read the same two sets after a reps correction. The recorded total remained 15 kg, the blank weight remained unknown and the shared feedback included Legs and Heat without its private note. The other cases included independent race clocks and recovering a saved proposal decision after a lost response.

The pull request records checks on the final revision and the reviewed gallery.
