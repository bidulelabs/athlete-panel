# 039: Explicit proposal revisions and bounded inbox reads

## Record

Status: proposed
Recorded on: 2026-12-13
Status basis: The [implementation request](../plans/agent-proposal-inbox.md) authorizes explicit links, individual application and confirmed bulk rejection. The storage design and limits await human review.

## Context

A waiting count that includes expired suggestions sends an owner to reviews that cannot be applied. Separate suggestions can cover exactly the same workouts. A replacement can also change the dates. The inbox needs to retain history without reading every proposal body.

## Decision and rationale

Derive expiry from the creation instant plus 168 hours. Persist owner decisions and supersession. Filter IDs in PostgreSQL before computing date bounds for one page. Publish the first active page, counts and next deadline through the existing workspace read. Fetch archive continuations and comparison details on demand.

Validate up to 20 distinct active parents under the same planning grant on a new submission. Parents already exist and links cannot be edited. Store direct IDs for comparison and up to 100 ancestor IDs for grouping and atomic supersession. Include nonempty metadata in the immutable digest so old envelopes keep their exact digest. The owner application transaction archives only active ancestors, identifying the applied replacement. Whole-change undo leaves the decision trail intact.

Reject a bounded list of explicit IDs with one idempotency key. A mismatch in the number of active rows rolls back the operation. Selection and confirmation confer no application authority.

## Consequences

- Existing proposals remain independent. Date overlap and identical wording give no evidence of intent.
- Stored ancestry duplicates some IDs, bounded to keep reads and updates predictable. A chain beyond the limit needs a fresh independent proposal.
- Counts and search still scan matching keys or text. Reconsider the indexes and polling strategy if large installations show slow workspace reads.
- Use the [upgrade procedure](../development.md#proposal-inbox-upgrade). See the [feature requirements](../features/agent-training.md#proposal-inbox) and [durable review](009-durable-proposal-review.md).
