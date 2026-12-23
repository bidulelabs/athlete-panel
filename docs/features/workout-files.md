# Workout files

## Purpose and scope

An athlete can take a circuit PDF to the gym, check a movement from a picture or animated GIF, and save a photo of the result. One file can appear in several workouts. The library belongs to the owner of the private instance. The owner can authorize [agent proposals](agent-training.md#workout-file-proposals) with new uploads, selected files or [full library access](agent-training.md#full-file-library). Public links, video and offline editing remain outside the scope.

## Intended behavior

**Approved for implementation.** The owner requested these six phases on 2026-12-18. The [execution record](../plans/workout-files.md) captures the requested behavior, the design choices and the verification limits.

- Add one or more files when preparing a workout or logging it afterwards. Choose the workout or a particular exercise, including two exercises with the same name. The editor keeps local selections until Save. Cancelling before submission leaves the library unchanged.
- Choose PDF, JPEG, PNG, still WebP or animated GIF, up to 20 MiB per file. Show a fixed image in the workout. The expanded view starts or stops GIF playback on request. The PDF reader supports page navigation and zoom.
- Open **Training plans → File library** to import, search by name, filter by format, preview, see uses, archive or restore. Archive hides a file from the picker. Existing links keep working. To delete permanently, open **Show archive**, select **Delete permanently** and confirm. All links must first be detached, including links on undated plans.
- Copying a workout, week or plan reuses its preparation files. The new workout has an empty log. Removing an exercise drops its preparation links and keeps logged results under the old exercise name. Linking an imported activity keeps log files. Clearing completion or unlinking detaches those files and retains the originals in the library.
- Reversing a training change restores the prior links. A permanently deleted original can block an undo. The whole undo then fails together.
- The [offline calendar](offline-calendar.md) prepares the five weeks of scheduled workouts, including those the athlete has never opened. Only preparation files are saved. A file used in both places appears offline with its preparation link.

On private instances, new Full coaching connections allow file proposals and downloads of all active originals by default. Archiving a file hides it from library searches and downloads until restoration. Plan requires opting in. Single-workout logging can only use selected metadata and uploads. With full library access disabled, the owner can select up to 24 active library items when approving the connection. The assistant sees their metadata and can suggest links to workouts or exercises. New files stay private to the pending proposal until approval. The owner sees the origin, preview, workout, date, exercise position and use before confirming all file placements. Undo detaches the new links and leaves accepted originals in the library.

For [managed files](agent-training.md#managing-selected-files), the owner can authorize replacement or detachment on a single workout or exercise. During review, the owner can independently approve permanent deletion of each unused original. Deleting any original disables undo for that proposal. Archive in the library to keep a reversible copy.

## Acceptance scenarios

| Action | Expected result | Verification |
| --- | --- | --- |
| Upload each supported format and replay the same request | Original bytes match. Each request identity creates one library item. Invalid content and oversized files fail. | [Storage tests](../../tests/integration/workout-files.test.ts) |
| Interrupt a library import after the server accepts a file | **Retry import** resumes at the first unconfirmed file. Every original appears once. | [Workspace tests](../../tests/e2e/workspace.spec.ts) |
| Save a log over a slow connection | The editor prevents changes and dismissal while saving. The submitted files remain attached. | [Workspace tests](../../tests/e2e/workspace.spec.ts) |
| Unlink an activity by correcting its sport, deleting an Apple Health record or excluding its source | Preparation links remain. Log files stay in the library and never carry into the next completion. Undoing the sport correction restores the log links. | [Activity tests](../../tests/integration/apple-health.test.ts) |
| Move two squats, remove the second, duplicate and undo | The right movement keeps its files. The removed movement keeps its recorded photo. No log files reach the copy. | [Lifecycle tests](../../tests/integration/workout-files.test.ts) |
| Match or unmatch a recording and request an agent context | Linking retains files. Unlinking detaches log files. Without explicit file access, the context contains no library identifiers or filenames. | [Recording tests](../../tests/integration/agent-strength-logs.test.ts) |
| Open an unseen workout offline | Read a two-page PDF, zoom and operate a GIF. Recover missing downloads after interrupted storage. | [Offline tests](../../tests/e2e/offline-calendar.spec.ts) |
| Try an unauthenticated download or use files in the public demo | Access denied. The shared demo has no library controls. | [Workspace tests](../../tests/e2e/workspace.spec.ts) |
| Search for an image and download a PDF after connection | Full library access covers newly added active originals. Selected-only, archived, stale, expired and revoked reads fail. | [Agent file tests](../../tests/integration/agent-files.test.ts) |
| Use an old library revision to replace or delete a file | Owner review and application refuse the change. Every deletion requires its own confirmation. | [Proposal tests](../../tests/integration/agent-files.test.ts) |
| Propose a circuit PDF and a shared squat image | The owner previews both. Applying requires explicit confirmation. Rejecting discards the pending upload. | [Browser tests](../../tests/e2e/agent-connect.spec.ts) · [Integration tests](../../tests/integration/agent-files.test.ts) |
| Replace a shared image, detach a log or delete an unused PDF | Other uses remain. Review and application block deletion if a use remains. Only a separate owner confirmation can delete an original. | [Management tests](../../tests/integration/agent-files.test.ts) |
| Restore a matched encrypted backup | Workout, archived original, thumbnail and links match the source. | [Operations tests](../../tests/integration/operations.test.ts) |

## Observed implementation

[Agent Bridge](../../plugins/agent-bridge/service.ts) checks library grants for each read. [File proposals](../../plugins/agent-bridge/proposal-files.ts) check the existing file revisions and the [owner review](../../plugins/agent-bridge/proposal-review.ts) repeats the checks. See [the implementation record](../plans/agent-file-library.md).

[Training](../../plugins/training/file-library.ts) verifies the file type against the filename and decoded content. An immutable library item has one ID, digest, original and optional static WebP thumbnail. The [link service](../../plugins/training/file-links.ts) validates the exercise identity in the workout transaction and stores link history separately from the training records. Changes to links alone advance the workout revision. The history sheet flags an attachment edit without listing private filenames.

The [editors](../../plugins/training/files-ui.tsx) send local files sequentially when the owner saves. Each pending upload has its own retry key. The server commits the workout and link edits together after the uploads succeed. A failed upload keeps the draft open. A failed library import lists confirmed uploads and keeps the original keys for retries while the dialog remains open. Successfully uploaded files stay in the library if the athlete abandons the draft after submitting. A tab reload loses unsubmitted local selections.

## Contracts and constraints

During the [coordinated upgrade](../development.md#workout-files-upgrade), run `pnpm db:migrate` to apply Training migration `004-workout-files.sql` and Agent Bridge migration `007-proposal-files.sql` when enabled. File management updates Training to 2.41.0 and Agent Bridge to 2.40.0 with contracts 2.58.0. It needs no additional SQL migration. Refresh the installed composition and CLI together.

The [contracts](../../packages/contracts/src/workout-files.ts) describe the picker, use list, attachment metadata, archive and deletion. The host checks owner authentication, deployment state and mutation origin. [ADR 047](../decisions/047-workout-files.md) covers storage and access. The public reader contains application code. Private bytes travel through the authenticated download route and stay out of the service worker cache.

Implementation limits include 1,000 PDF pages, 50 million input pixels per still image, 500 GIF frames and 100 million pixels across the frames. Password-protected PDFs are unsupported. The reader draws one page at a time with a bounded canvas. It displays the page image, without interactive PDF forms. A device can retain an older copy until online refresh, removal or expiry. Backups have their own retention schedule. [Operator instructions](../development.md#workout-files-upgrade)
