# 054. Match all past races within the approved history period

## Record

Status: accepted for the Full coaching defaults on 2026-12-22.

The [owner's request](../plans/full-coaching-race-matching.md#scope) covers the three race matching permissions, history-wide access and the 20-race proposal limit. Batch order and the CLI option are implementation choices.

## Context

The [Full coaching preset](050-full-coaching-defaults.md) includes available permissions by default. [Race recording proposals](051-race-recordings.md) originally required individual selection even for Full coaching. A person with more than 20 races had to approve multiple connections.

## Decision and rationale

Store an explicit all-races choice under activity history for new private Full coaching approvals with Race analysis. Search, link proposals and provider route imports are separate rights. The approval screen shows all three. Other presets keep their previous defaults. No saved grant gains access through its preset label.

Resolve races within the approved dates when reading, including backdated additions. Training returns stable race IDs in date order. Race analysis scores at most 20 at a time. Each batch contains the evidence used for that proposal. Only the owner can apply it. The server checks authorization and evidence again before recording a link or requesting a missing track.

## Consequences

- A single approval covers the eligible history. The owner can restrict matching to selected races or exclude recorded activities.
- Large histories require multiple reads. Adding or dating a race differently can change batch membership, so a stale proposal may require a new read.
- The previous parser cannot read the all-races option. Follow the [coordinated upgrade](../development.md#race-recording-upgrade) before using it.
- Revisit the batch design if recurring imports change race dates often enough to disrupt review.

## Relationships

This extends [decision 050](050-full-coaching-defaults.md) to race matching. It preserves [decision 051](051-race-recordings.md) on independent recording links and owner confirmation and the [history period](044-open-agent-dates.md) approved for the connection.
