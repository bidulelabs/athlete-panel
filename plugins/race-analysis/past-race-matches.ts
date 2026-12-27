import {
  pastRaceName,
  type PastRaceDraft,
  type PastRacePreview,
  type TrainingEvent,
  type SourceActivity,
} from '@athlete-panel/contracts';

type Identity = Pick<
  PastRaceDraft,
  | 'date'
  | 'title'
  | 'raceType'
  | 'distanceMeters'
  | 'variant'
  | 'draftRef'
  | 'sourceUrl'
  | 'editionId'
  | 'activityId'
>;
const edition = (s?: string) => s && pastRaceName(s).replaceAll(' ', '');
// Edition IDs are provider-local. A bare year or code cannot join unrelated races.
function sameEdition(a: Identity, b: Identity) {
  const id = edition(a.editionId);
  if (!id || id !== edition(b.editionId) || !a.sourceUrl || !b.sourceUrl) return false;
  const provider = new URL(a.sourceUrl).hostname;
  return provider.length > 0 && provider === new URL(b.sourceUrl).hostname;
}
function differentVariant(a: Identity, b: Identity) {
  if (a.variant && b.variant && pastRaceName(a.variant) !== pastRaceName(b.variant)) return true;
  return !!(
    a.distanceMeters &&
    b.distanceMeters &&
    Math.abs(a.distanceMeters - b.distanceMeters) >
      Math.max(100, Math.min(a.distanceMeters, b.distanceMeters) * 0.02)
  );
}

// A provider's profile or results page alone is not a stable edition identifier.
export function matchingIdentity(a: Identity, b: Identity): string | undefined {
  if (a.draftRef === b.draftRef) return 'Same import reference';
  if (a.activityId && a.activityId === b.activityId) return 'Same recording used as source';
  if (differentVariant(a, b)) return;
  if (sameEdition(a, b)) return 'Same edition and source';
  // A named or measured second course needs an explicit owner decision when the other course is unknown.
  if (!!a.distanceMeters !== !!b.distanceMeters || !!a.variant !== !!b.variant) return;
  if (
    a.date === b.date &&
    a.raceType === b.raceType &&
    pastRaceName(a.title) === pastRaceName(b.title)
  )
    return 'Same date, name and type with no conflicting variant';
}

export function importedIdentity(event: TrainingEvent & { raceType?: 'road' | 'trail' }): Identity {
  return {
    draftRef: event.id,
    ...event.pastRace,
    date: event.date,
    title: event.title,
    raceType: event.raceType ?? 'trail',
    distanceMeters: event.pastRace?.distanceMeters ?? event.raceEdition?.distanceMeters,
    variant: event.pastRace?.variant ?? event.raceEdition?.variant,
  };
}

export function recordingWarnings(draft: PastRaceDraft, recordings: SourceActivity[] | null) {
  const warnings: string[] = [];
  if (recordings && recordings.length > 1)
    warnings.push('Multiple recordings. Check for a second race, duplicate watches or warm-ups.');
  for (const a of recordings ?? []) {
    if (a.localDate !== draft.date || a.start < '02:00' || a.start >= '22:00')
      warnings.push('Near midnight or on a different local date. Check the race day.');
    if (/warm[ -]?up|cool[ -]?down|échauffement/i.test(a.title))
      warnings.push('Possible warm-up or cool-down. Check the source.');
    if (
      a.distanceMeters != null &&
      draft.distanceMeters &&
      Math.abs(a.distanceMeters - draft.distanceMeters) > draft.distanceMeters * 0.15
    )
      warnings.push('Recorded and nominal distances differ by more than 15%.');
  }
  if (draft.sourceDate && draft.sourceDate !== draft.date)
    warnings.push('The source and proposed dates differ.');
  return [...new Set(warnings)];
}

export function compareRace(
  draft: PastRaceDraft,
  event: TrainingEvent,
  associated: string | undefined,
) {
  if (event.raceType === 'cycling') return;
  const other = importedIdentity({ ...event, raceType: event.raceType });
  if (draft.activityId && associated === draft.activityId)
    return { certain: true, reason: 'Recording already linked to this race' };
  const match = matchingIdentity(draft, other);
  if (match) return { certain: true, reason: match };
  const original = event.pastRace?.original;
  if (original && matchingIdentity(draft, { ...other, ...original }))
    return { certain: true, reason: 'Same original race before a later edit' };
  if (event.date === draft.date)
    return {
      certain: false,
      reason: differentVariant(draft, other)
        ? 'Same day, different distance or variant'
        : 'Same day. Check for a renamed or separate race',
    };
  if (sameEdition(draft, other))
    return {
      certain: false,
      reason: 'Same edition, different variant. Check the correct distance',
    };
}

export function blocked(draft: PastRaceDraft, reason: string): PastRacePreview {
  return {
    draftRef: draft.draftRef,
    disposition: 'blocked',
    existing: [],
    recordings: null,
    reasons: [reason],
  };
}
