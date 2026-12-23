# Agent access to the workout file library

## Scope

The owner asked for full file library access for the AI agent by default in Full coaching and continued approval of every change and deletion. The preceding example covered searching guides, reading PDFs and images, comparing duplicates, locating unused files and proposing replacements across workouts.

## Implementation

[Decision 057](../decisions/057-agent-file-library.md) and the [agent specification](../features/agent-training.md#full-file-library) define the permission. Choosing active originals keeps the owner archive private. Full access follows new files while connected. The [CLI](../../scripts/lib/agent-client.ts) downloads only one revision at a time into a new private file. The owner can still share selected metadata, decline changes and confirm individual permanent deletions.

## Verification and release

The repository check passed with 2,443 unit tests and lint warnings. The first integration run spanned a change to the download response header. The focused rerun and then all 922 integration tests passed on the updated code. The production web and worker build passed. Twenty private browser cases passed across desktop and phone, including permissions, selected-file fallback, private downloads, deletion confirmation and workout logging in both themes. Six public demo checks passed, including denial of library searches. The initial browser run exposed a download failure when validating the transfer length. The CLI now counts bytes while receiving and verifies the content digest. The [CLI tests](../../tests/unit/agent-cli.test.ts) exercise invalid, oversized and corrupt downloads.

Verification uses isolated synthetic data. Follow the [workout files upgrade](../development.md#workout-files-upgrade) before enabling the new scope on a private installation. No production deployment or private athlete data access.
