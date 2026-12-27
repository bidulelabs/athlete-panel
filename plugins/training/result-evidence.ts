import {
  publishedFields,
  resultKeys,
  safeResultsUrl,
  type PublishedSource,
  type RaceReview,
  type ResultDesignation,
  type ResultEvidence,
  type ResultField,
  type TrainingEvent,
} from '@athlete-panel/contracts';

type RaceIdentity = Pick<TrainingEvent, 'title' | 'date' | 'kind' | 'raceEdition' | 'pastRace'>;

// The owner confirms a specific competitor and course. A matching URL, name,
// calendar date or external event ID alone never identifies the runner.
export function resultIdentityProblem(race: RaceIdentity, selected: ResultDesignation) {
  if (race.kind !== 'race' || race.title !== selected.eventName || race.date !== selected.date)
    return 'Check the exact race name and date before selecting the source.';
  if ([race.raceEdition?.variant, race.pastRace?.variant].some((v) => v && v !== selected.variant))
    return 'The course variant differs from the saved edition.';
  if (race.pastRace?.editionId && race.pastRace.editionId !== selected.editionRef)
    return 'The edition reference differs from the imported race.';
  return null;
}

export function sourceProblem(
  race: RaceIdentity,
  designation: ResultDesignation | undefined,
  source: PublishedSource,
  today: string,
) {
  if (!designation) return 'Ask the owner to select a results source and runner in Review.';
  if (source.runnerRef !== designation.runnerRef)
    return 'Different competitor. Check the bib or runner ID with the owner.';
  if (source.checkedOn < race.date || source.checkedOn > today)
    return 'Check the source date. Use the race date through today.';
  if (source.variant !== designation.variant || source.editionRef !== designation.editionRef)
    return 'Different course or edition. Ask the owner to verify the variant.';
  if (
    source.url !== designation.url ||
    source.kind !== designation.kind ||
    source.provider !== designation.provider
  )
    return 'The selected results source changed. Refresh and verify the source.';
  return resultIdentityProblem(race, source) ?? resultIdentityProblem(race, designation);
}

type Patch = Partial<Pick<RaceReview, ResultField>>;
export function resultChanges(prior: Patch | undefined, patch: Patch) {
  return resultKeys.filter(
    (k) => patch[k] !== undefined && (patch[k] ?? null) !== (prior?.[k] ?? null),
  );
}

function pick(fields: ResultField[], values: Patch): Patch {
  return Object.fromEntries(fields.map((k) => [k, values[k]]));
}

export function evidenceHistory(review?: RaceReview): ResultEvidence[] {
  if (!review) return [];
  if (review.resultEvidence) return review.resultEvidence;
  // Old rows have no verified provenance. Preserve them on first correction.
  const keys = resultKeys.filter(
    (k) => review[k] != null && (k !== 'resultsUrl' || safeResultsUrl(review.resultsUrl)),
  );
  return keys.length
    ? [{ source: 'owner', revision: review.revision, status: 'legacy', values: pick(keys, review) }]
    : [];
}

function sameSource(saved: PublishedSource | 'owner', incoming: PublishedSource) {
  return (
    saved !== 'owner' &&
    saved.editionRef === incoming.editionRef &&
    Object.entries(incoming).every(([key, v]) => saved[key as keyof PublishedSource] === v)
  );
}

export function attributedChanges(
  prior: RaceReview | undefined,
  values: Patch,
  source?: PublishedSource,
) {
  const fields = resultChanges(prior, values);
  if (!source || !prior) return fields;
  const previous = currentEvidence(prior);
  return resultKeys.filter(
    (k) =>
      fields.includes(k) ||
      (values[k] != null &&
        !previous.some((e) => e.values[k] !== undefined && sameSource(e.source, source))),
  );
}

export function evidenceForChange(
  prior: RaceReview | undefined,
  values: Patch,
  source?: PublishedSource,
  recordedOn?: string,
) {
  const keys = attributedChanges(prior, values, source);
  if (!keys.length) return prior?.resultEvidence;
  const entry: ResultEvidence = {
    source: source ?? 'owner',
    status: 'confirmed',
    ...(recordedOn && { recordedOn }),
    revision: (prior?.revision ?? 0) + 1,
    values: pick(keys, values),
  };
  return [...evidenceHistory(prior), entry];
}

// Projection includes only sources for live values. Cleared and superseded
// assertions stay in owner history and the undo log.
export function currentEvidence(review?: RaceReview) {
  const seen = new Set<ResultField>();
  return evidenceHistory(review)
    .slice()
    .reverse()
    .flatMap((e) => {
      const keys = resultKeys.filter((k) => {
        if (seen.has(k) || e.values[k] === undefined) return false;
        seen.add(k);
        return e.values[k] != null && review?.[k] === e.values[k];
      });
      return keys.length ? [{ ...e, values: pick(keys, e.values) }] : [];
    });
}

export function resultDiscrepancies(values: Patch) {
  const { finishers, starters, dnfs, overallFieldSize } = values;
  const warnings: string[] = [];
  if (starters != null && (finishers != null || dnfs != null)) {
    if (finishers == null || dnfs == null)
      warnings.push('Incomplete totals. Missing counts remain unknown.');
    else if (finishers + dnfs !== starters)
      warnings.push('Finishers plus DNFs differ from starters. Verify the reported populations.');
  }
  if (finishers != null && overallFieldSize != null && finishers !== overallFieldSize)
    warnings.push('The overall field size differs from reported finishers.');
  return warnings;
}

export function publishedSummary(review?: RaceReview, designation?: ResultDesignation) {
  return {
    ...Object.fromEntries(
      Object.keys(publishedFields).map((k) => [
        k,
        review?.[k as keyof typeof publishedFields] ?? null,
      ]),
    ),
    ...(designation && { designation }),
    evidence: currentEvidence(review),
    discrepancies: resultDiscrepancies(review ?? {}),
  };
}
