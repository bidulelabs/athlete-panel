import {
  resultKeys,
  resultLabels,
  safeResultsUrl,
  type ImportView,
  type ImportProjection,
} from '@athlete-panel/contracts';

const tracks = {
  none: 'Link only',
  keep: 'Keep existing track',
  provider: 'Include provider track',
  tryGarmin: 'Try Garmin for GPS',
};

const time = (seconds: number) =>
  [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((v, i) => String(v).padStart(i ? 2 : 1, '0'))
    .join(':');

// Compare the two submitted instructions. Owner decisions, match evidence
// revisions, generated record IDs and preview digests have separate lifetimes.
function fields(row?: ImportView): Record<string, string> {
  if (!row) return {};
  const { create, link, result, skip, evidence } = row.request;
  const values: Record<string, string> = {
    Race: row.title,
    Date: row.date,
    Inclusion: skip ? 'Skip' : 'Propose',
    Evidence: evidence,
  };
  if (create) {
    values['New race'] = create.raceType;
    if (create.variant) values.Course = create.variant;
    if (create.editionId) values.Edition = create.editionId;
    if (create.sourceDate) values['Source date'] = create.sourceDate;
    if (create.sourceUrl)
      values['Race source'] = safeResultsUrl(create.sourceUrl) ?? 'Link withheld';
    if (create.activityId) values['Source activity'] = create.activityId;
    if (create.distanceMeters != null) values['Distance (m)'] = String(create.distanceMeters);
    if (create.ascentMeters != null) values['Climb (m)'] = String(create.ascentMeters);
    if (create.multiStageTotal) values['Series total'] = 'Yes';
  }
  if (link) {
    values.Recording = link.activityId;
    values.GPS = tracks[link.route];
  }
  if (!result) return values;
  const { source } = result;
  values['Result source'] = source === 'owner' ? 'Owner supplied' : source.provider;
  if (source !== 'owner') {
    values['Source type'] = source.kind;
    values['Published race'] = source.eventName;
    values['Published date'] = source.date;
    values['Published course'] = source.variant;
    if (source.editionRef) values['Published edition'] = source.editionRef;
    values.Runner = source.runnerRef;
    values['Source link'] = safeResultsUrl(source.url) ?? 'Link withheld';
    values['Checked on'] = source.checkedOn;
  }
  for (const key of resultKeys) {
    const value = result.values[key];
    if (value === undefined) continue;
    values[resultLabels[key]] =
      value === null
        ? 'Clear saved value'
        : key === 'resultsUrl'
          ? (safeResultsUrl(String(value)) ?? 'Link withheld')
          : key === 'officialSeconds'
            ? time(Number(value))
            : String(value);
  }
  return values;
}

const identity = (row: ImportView) =>
  row.request.raceId ? 'race/' + row.request.raceId : 'draft/' + row.request.ref;

export function compareImportRows(previous?: ImportProjection, current?: ImportProjection) {
  const prior = new Map(previous?.rows.map((r) => [identity(r), r]));
  const next = new Map(current?.rows.map((r) => [identity(r), r]));
  return [...new Set([...next.keys(), ...prior.keys()])].flatMap((id) => {
    const a = prior.get(id);
    const b = next.get(id);
    const row = (b ?? a)!;
    const before = fields(a);
    const after = fields(b);
    const keys = Object.keys({ ...before, ...after }).filter((k) => before[k] !== after[k]);
    if (!keys.length) return [];
    const direction =
      !previous || !current ? 'Import row' : !a ? 'Added' : !b ? 'Omitted' : 'Changed';
    return [
      {
        label: [direction, row.title, row.date].join(' · '),
        fields: keys,
        values: keys.map((field) => ({
          field,
          before: before[field] ?? 'Not proposed',
          after: after[field] ?? 'Not proposed',
        })),
      },
    ];
  });
}
