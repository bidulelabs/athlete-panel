# Match workouts and recordings by main sport

## Record

Status: accepted

Recorded on: 2026-12-31

Status basis: the owner selected the [matching rules and implementation scope](../plans/workout-subtype-matching.md#in-scope) and explicitly requested implementation on that date. Deployment remains an operator action.

## Context

A device can report Running for a planned Road running workout. Requiring the recording to name the prescribed subtype left that pair unlinked. Correcting a valid label solely to establish a link would distort the training history. Calendar overlap warnings and checks for separate logs also used the old comparison.

## Decision and rationale

Use the main sport for manual links, automatic links, reviewed choices and link validation. Validate each classification independently. Preserve both subtypes and keep an existing link after a same-sport correction. A link says which recording fulfilled a workout. It makes no claim that the athlete followed every planned detail.

Count all eligible same-day candidates before automatic assignment. Give an exact subtype no preference. The athlete chooses when either side has alternatives. Only first imports enter automatic matching. Existing unlinked recordings remain available for manual selection and count towards ambiguity. Use a separate comparison for duplicate checks to preserve the existing warnings and owner confirmations.

## Consequences

- Athletes can link workouts without changing how they planned or recorded them.
- Broad groups can link different disciplines. Yoga can complete Strength training if each is the only eligible Gym & fitness candidate. The athlete can unlink the pair or undo the automatic change. Revisit this rule if particular groups produce unwanted matches.
- More pairs may require review. Existing authorizations and the exact reviewed workout and recording revisions still apply.
- An older release can reject the saved link on workspace load. Follow the [upgrade and recovery instructions](../development.md#workout-matching-by-main-sport).

## Relationships

- Replaces only the prescribed subgroup requirement in [ADR 011](011-garmin-sport-hierarchy.md). Classification and source identity remain unchanged.
- Retains the import timing, mutual uniqueness and undo protections of [ADR 021](021-automatic-activity-linking.md).
- [Training workspace](../features/training-workspace.md#calendar-state-clarity-and-automatic-garmin-linking) and [sport validity](../features/garmin-sport-planning.md#classification-and-linking) define the behavior.
