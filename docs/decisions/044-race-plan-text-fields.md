# 044: Race plan without assumptions and open questions

## Record

Status: proposed
Recorded on: 2026-12-16
Status basis: awaiting the maintainer's answer on [issue #393](https://github.com/bidulelabs/athlete-panel/issues/393).

## Context

[ADR 023](023-race-plan-record.md) made assumptions and open questions part of the race plan, written by an assistant and reviewed with the plan. In use, the owner settles them in the conversation with the assistant before the proposal. On the page they are two more texts to read and keep up to date, next to a briefing that is often long and pacing rows that are blank by default.

Stored race plans hold both lists in a strict schema that every workspace read parses, and a proposal already waiting holds them in its stored commands, which review and apply parse again. A schema that stops knowing the two fields would break those reads.

## Decision and rationale

Keep the two fields in the stored plan, with an empty list as their default, and stop using them:

- Nothing in the application shows or writes them: the Preparation fold and its summary, the copy window and the proposal summary are gone. A new plan stores empty lists.
- A proposal submitted by an assistant is refused when it carries them. A proposal already waiting still reads, reviews (its rows still name them, since applying writes them) and applies as it was written, and a plan stored with them keeps them untouched.
- The owner commands still accept the two fields, only so that applying a waiting proposal keeps working; the Preparation form never sends them.

Dropping the fields at apply time was rejected: the review compares the edits an apply produces with the edits stored at submission, so a waiting proposal would be refused as changed.

The briefing of a new assistant proposal is limited to 1,500 characters instead of 4,000. The stored plan and the owner keep 4,000, so no stored plan or waiting proposal is affected. Preparation no longer lists the course sections as blank pacing rows: it shows the sections the plan holds.

## Consequences

- Expected benefit: a shorter Preparation tab, and a proposal limited to what the owner has to review.
- Compatibility cost: none for stored data. An older assistant skill that still sends the two lists gets a refusal and must use the updated skill.
- Revisits the part of ADR 023 that made assumptions and open questions travel with the proposal. The rest of ADR 023 stands.
- Reconsider removing the stored fields when no plan or proposal holds them any more.

## Relationships

- Extends [race plan as a Training record](023-race-plan-record.md).
- Requirements and acceptance: [race preparation](../features/race-preparation.md) and [agent training](../features/agent-training.md#race-plan-proposals).
