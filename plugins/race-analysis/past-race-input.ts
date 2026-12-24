import {
  pastRaceDraftSchema,
  type PastRaceDraft,
  type PastRacePreview,
} from '@athlete-panel/contracts';

export const columns = [
  'date',
  'title',
  'type',
  'km',
  'ascent',
  'url',
  'edition',
  'variant',
  'stageTotal',
] as const;
export type Fields = Record<(typeof columns)[number], string> & { activityId?: string };
export type ImportRow = {
  draftRef: string;
  original?: string;
  sourceDate?: string;
  fields: Fields;
  invalid?: string;
  values?: PastRaceDraft;
  preview?: PastRacePreview;
  skipped?: boolean;
  saved?: { changeId: string; raceId: string };
  key: string;
};
export function inputRow(raw: Partial<Fields> = {}, original?: string): ImportRow {
  return {
    draftRef: crypto.randomUUID(),
    key: crypto.randomUUID(),
    original,
    fields: {
      date: '',
      title: '',
      type: '',
      km: '',
      ascent: '',
      url: '',
      edition: '',
      variant: '',
      stageTotal: '',
      ...raw,
    },
    sourceDate:
      raw.date &&
      /^\d{4}-\d{2}-\d{2}$/.test(raw.date) &&
      !isNaN(Date.parse(raw.date)) &&
      new Date(raw.date).toISOString().slice(0, 10) === raw.date
        ? raw.date
        : undefined,
  };
}
function cellsOf(line: string) {
  const delim = line.includes('\t') ? '\t' : ',';
  const fields = [] as string[];
  let value = '',
    quoted = false,
    closed = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted && char === '"' && line[i + 1] === '"') {
      value += '"';
      i++;
      continue;
    }
    if (char === '"') {
      if (quoted) {
        closed = true;
        quoted = false;
      } else if (!closed && !value.trim()) quoted = true;
      else throw Error('Unexpected quote. Check the original row.');
    } else if (!quoted && char === delim) {
      fields.push(value.trim());
      value = '';
      closed = false;
    } else if (closed && char?.trim()) throw Error('Missing separator after a quoted field.');
    else value += char;
  }
  if (quoted) throw Error('Unclosed quote. Keep each entry on one line.');
  return [...fields, value.trim()];
}
// One physical line per race. A malformed row must not shift later columns or records.
export function pastedRows(text: string) {
  const rows: ImportRow[] = [];
  for (const raw of text.split(/\r?\n/).filter((s) => s.trim())) {
    try {
      const fields = cellsOf(raw);
      if (!rows.length && fields.slice(0, 3).join(',').toLowerCase() === 'date,title,type')
        continue;
      const row = inputRow(Object.fromEntries(columns.map((k, i) => [k, fields[i] ?? ''])), raw);
      if (fields.length < 3 || fields.length > columns.length)
        row.invalid = 'Expected 3 to 9 columns. Check the original values.';
      rows.push(row);
    } catch (error) {
      rows.push({ ...inputRow({}, raw), invalid: (error as Error).message });
    }
  }
  if (!rows.length || rows.length > 25) throw Error('Paste between 1 and 25 races at a time.');
  return rows;
}
export function validateInput(row: ImportRow): ImportRow {
  if (row.invalid) return row;
  const f = row.fields;
  if (f.km && !/^\d+(?:\.\d{1,3})?$/.test(f.km))
    return { ...row, invalid: 'Use a distance in km, such as 21.1.' };
  if (f.ascent && !/^\d+$/.test(f.ascent))
    return { ...row, invalid: 'Use whole metres of ascent or leave it blank.' };
  if (f.stageTotal && !/^(yes|no)$/i.test(f.stageTotal))
    return { ...row, invalid: 'Stage total must be yes or no.' };
  const parsed = pastRaceDraftSchema.safeParse({
    draftRef: row.draftRef,
    title: f.title,
    date: f.date,
    raceType: f.type.toLowerCase(),
    ...(row.sourceDate && { sourceDate: row.sourceDate }),
    ...(f.activityId && { activityId: f.activityId }),
    ...(f.url && { sourceUrl: f.url }),
    ...(f.edition && { editionId: f.edition }),
    ...(f.variant && { variant: f.variant }),
    ...(f.km && { distanceMeters: Math.round(Number(f.km) * 1000) }),
    ...(f.ascent && { ascentMeters: Number(f.ascent) }),
    ...(f.stageTotal.toLowerCase() === 'yes' && { multiStageTotal: true }),
  });
  if (!parsed.success)
    return {
      ...row,
      invalid: parsed.error.issues
        .map((i) => {
          const field = i.path[0];
          return field === 'date'
            ? 'Use a real date in YYYY-MM-DD format.'
            : field === 'raceType'
              ? 'Choose road or trail.'
              : field === 'title'
                ? 'Enter a race name (1–255 characters).'
                : field === 'sourceUrl'
                  ? 'Enter a public HTTP or HTTPS source URL.'
                  : String(field) + ' · ' + i.message;
        })
        .join(' '),
    };
  return { ...row, values: parsed.data };
}
