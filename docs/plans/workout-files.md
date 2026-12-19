# Workout file execution record

On 2026-12-18 the owner approved implementing all six phases in the private Athlete Panel application. They requested PDF, JPEG, PNG, WebP and animated GIF, reusable library entries, workout and exercise attachments before and after training, thumbnails, offline preparation materials and guarded permanent deletion. Resetting a workout log should leave the photo in the library. [Feature specification](../features/workout-files.md) · [Storage decision](../decisions/047-workout-files.md)

## Agent attachments

On 2026-12-19 the owner requested attachment proposals with both agent-provided files and library files selected for sharing. [ADR 049](../decisions/049-agent-workout-files.md) describes the permission, temporary storage and review design. The [agent specification](../features/agent-training.md#workout-file-proposals) defines the limits and approval flow.

The bridge accepts uploads only on opted-in planning connections. The standalone agent and the checkout CLI support explicit paths on preflight and submission. The review shows the file source, preview and target before the owner confirms. The shared training transaction applies the attachments and records their history. Existing grants keep their previous access.

### Agent verification

After rebasing onto `2bb28840`, the local production build and `pnpm check` passed with 2,377 unit tests and 171 documentation files. The integration run passed 840 tests. The 50 selected browser cases passed on synthetic data in desktop Chromium, mobile Chromium and offline iPhone WebKit projects across both themes. The standalone CLI proposed a PDF and a selected image together. The single-workout approval placed a new image on the correct logged exercise. A weight-only connection had no file option. These were local checks on disposable storage. No private server or physical phone was involved.

### Review follow-up for PR #439

The [attachment tests](../../tests/integration/agent-files.test.ts) reproduced a preflight refusal when a grant covered only the performed day and the workout log was unchanged. The fix uses the performed day for log-only file edits. The regression cases cover preflight, submission, review, approval and undo, plus the scheduled date and owner restrictions for mixed preparation and log files.

PDF decoding and image processing now take place before the write lock. The transaction rechecks the connection, file selection and pending storage budget. The production build and `pnpm check` passed with 2,377 unit tests. All 842 integration cases passed, followed by a focused run of 14 file tests with the final assertions. All 50 selected browser cases passed again, including the singular file count on the approval receipt in both themes on desktop and an emulated phone.

## Delivered scope

1. A local PDF reader and an image viewer are shared by Calendar and Training. The GIF stays still until started.
2. Training owns the PostgreSQL originals, previews and link history. The host checks owner access to binary downloads. The demo excludes private files.
3. Training reconciles links across edit, copy, removal, activity matching, clear and undo. Only preparation links follow a copy. Removed exercises with log files retain their old name.
4. The workout and completion editors accept files from the device and library. **Training plans → File library** provides search, format filters, previews, usage checks, archive, restore and permanent deletion.
5. The five-week calendar saves each preparation file once per device copy. Missing items remain visible for retry. IndexedDB rejects stale writes after removal.
6. Integration tests exercise the encrypted backup and recovery path with an archived image, its thumbnail, workout and link. The [operator guide](../development.md#workout-files-upgrade) covers upgrade steps.

The implementation uploads pending files after the user presses Save, before committing the workout and its links in one transaction. This differs from saving the workout first in the initial proposal. It keeps link failures from partially changing a workout. A successful upload can remain unused if the subsequent write fails or the athlete closes the draft. The editor keeps its retry keys and returned IDs until closed.

## Verification

Checks use synthetic data. The initial test runs used isolated databases on a local PostgreSQL 17 cluster. A subsequent local preview and UI review used separate PostgreSQL 17 containers in Docker. No private instance was migrated or deployed.

- A separate database was migrated and seeded with the previous source revision `46b054b9` before applying the new migration. The upgraded workspace loaded all 15 seeded workouts.
- A local sample of twelve 512 × 512 noise PNGs totalled 9,461,100 bytes. Upload service calls including decoding and storage took 12–16 ms each. Attaching all twelve in one workout write took 10 ms. Matched encrypted archives grew from 8,240,510 to 19,211,424 bytes. The second archive took about three seconds. These figures describe a single local run and exclude network transfer.
- The [browser checks](../../tests/e2e/offline-calendar.spec.ts) use Chromium desktop, Chromium phone emulation and iPhone WebKit emulation. They include a cold launch, a PDF with text and image content, a rendered pixel check on the zoomed last page, explicit GIF playback, a missing-file retry, both ends of the five-week window and removal during download. The interrupted-write case aborts an IndexedDB transaction. It simulates a storage failure without filling a device.
- Physical phone performance, an actual full device, and a production proxy upgrade remain unverified.

### Screenshots

The local UI review covered 44 views in both themes on desktop and an emulated phone. The examples below use synthetic workouts and original illustrations.

| Desktop | Phone |
| --- | --- |
| [Choose a file for an exercise](../images/workout-files/desktop-light-picker.png) | [Read a circuit PDF](../images/workout-files/phone-light-pdf.png) |
| [Manage the library](../images/workout-files/desktop-dark-library.png) | [Compare preparation and log files](../images/workout-files/phone-dark-log.png) |
| [Review an agent's attachments](../images/workout-files/desktop-dark-proposal.png) | [Confirm a PDF and a shared exercise image](../images/workout-files/phone-light-proposal.png) |

### Local results

| Check | Evidence |
| --- | --- |
| Production build | `pnpm build` completed for the web app, offline reader and background worker. |
| Integration | All 776 cases passed in 48 files on PostgreSQL 17. The storage and agent strength suites passed again after extracting the file validation and link helpers (22 cases). |
| Private browser paths | The final 20-case run passed on desktop and phone Chromium and mobile WebKit. It covers file handling in both themes, ordinary workout saves, and a failed second upload followed by a retry and reuse of the first file. Two files produced exactly three upload attempts. |
| Additional logging | An earlier 38-case run included 20 desktop and phone checks of approved workout logs, linked activities, new workouts and different performed dates. |
| Shared demo | All 28 desktop and phone checks passed on a separate local public-demo database, including denied file requests and the absence of the library button. |
| Browser write assertions | The test harness checks the public operation contract to distinguish authenticated reads from mutations. Unknown plugin operations and multipart uploads still count as writes. |
| Regression checks | 35 cases passed across the affected browser suites, including history, plan editing, focus return, Markdown, activity and weekly summaries, week rollover, cross-tab removal and seven-day expiry. |
| Repository checks | `pnpm check` passed, including type checks, generated references, plugin boundaries, 2,272 unit tests and 166 documentation files. Lint reported 429 warnings and no errors. |

### Pull request verification

The [first CI run](https://github.com/bidulelabs/athlete-panel/actions/runs/50270980099) counted read-only workout file requests as writes in the cycling export and trainer control tests. Both tests now check the operation contract for plugin POSTs and continue to flag other API writes. All eight affected cases passed locally on desktop and emulated mobile in both themes. Ten unit cases cover request classification, including uploads and unknown operations. The subsequent `pnpm check` passed with 2,282 unit tests.

### Review follow-up

Three synthetic cases reproduced stale log links after an incompatible sport correction, an Apple Health deletion and a source exclusion. The shared commit path now reconciles links under the same audit ID as the workout change. The cases check that preparation links survive, a later completion starts without the old log files and undo restores the sport correction and its links together.

The completion editor blocks edits and dismissal while saving. Direct library imports retain the retry keys for unconfirmed files and list confirmed filenames. File previews now depend on stable file metadata. The upgrade instructions identify the migration and installed plugin versions.

Local verification passed with `pnpm check` (2,282 unit tests), `pnpm test:integration` (779 tests) and `pnpm build`. All 24 selected Playwright cases passed on synthetic data across desktop, emulated mobile and offline iPhone projects. Coverage included a paused log upload, a library upload whose response was lost after commit, and cold offline viewing in both themes.
