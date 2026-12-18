import type { ZodType } from 'zod';
import { AppError } from './errors';
import { connection, type Transaction } from './db';

export type StoredRecord = { id: string; revision: number; [key: string]: unknown };
export type RecordSelection = {
  range?: { from: string; to: string };
  dates?: readonly string[];
  ids?: readonly string[];
  externalIds?: readonly string[];
};
/** A plugin receives a repository for its own declared schema, never another plugin's ORM types. */
export class RecordRepository<T extends StoredRecord> {
  constructor(
    readonly schema: string,
    private readonly schemas: Record<string, ZodType<T>>,
    /** Optional plugin projection. External identity lookups must see the writer's raw records. */
    private readonly readRelation = 'records',
  ) {
    const identifier = /^[a-z][a-z0-9_]*$/;
    if (!identifier.test(schema)) throw new Error('Invalid schema');
    if (!identifier.test(readRelation)) throw new Error('Invalid read relation');
  }
  async list(kind: string, tx?: Transaction): Promise<T[]> {
    const sql = tx ?? connection();
    const rows = await sql<
      { data: unknown }[]
    >`select data from ${sql(this.schema + '.' + this.readRelation)} where kind=${kind} and deleted=false order by id`;
    return rows.map((row) => this.parse(kind, row.data));
  }
  async range(
    kind: string,
    from: string,
    to: string,
    includeIds: string[] = [],
    tx?: Transaction,
  ): Promise<T[]> {
    return this.select(kind, { range: { from, to }, ids: includeIds }, tx);
  }
  /** The caller names the records needed for a projection or transaction; no filter means no rows. */
  async select(kind: string, selection: RecordSelection, tx?: Transaction): Promise<T[]> {
    const ids = [...new Set(selection.ids ?? [])],
      externalIds = [...new Set(selection.externalIds ?? [])];
    const dates = [...new Set(selection.dates)];
    if (!selection.range && !dates.length && !ids.length && !externalIds.length) return [];
    const sql = tx ?? connection(),
      range = selection.range;
    const dateMatch = range
      ? sql`(data->>'localDate'>=${range.from} and data->>'localDate'<=${range.to})`
      : sql`false`;
    const rows = await sql<
      { data: unknown }[]
    >`select data from ${sql(this.schema + '.' + (externalIds.length ? 'records' : this.readRelation))} where kind=${kind} and deleted=false
      and (${dateMatch} ${dates.length ? sql`or data->>'localDate'=any(${dates}::text[])` : sql``}
        ${ids.length ? sql`or id=any(${ids})` : sql``}
        ${externalIds.length ? sql`or data->>'externalId'=any(${externalIds})` : sql``}) order by id`;
    return rows.map((row) => this.parse(kind, row.data));
  }
  private parse(kind: string, value: unknown): T {
    const schema = this.schemas[kind];
    if (!schema)
      throw new AppError('invalid_record_kind', 'Unsupported repository record kind.', 500);
    return schema.parse(value);
  }
  async save(kind: string, record: StoredRecord, tx: Transaction) {
    this.parse(kind, record);
    await tx`insert into ${tx(this.schema + '.records')} (kind,id,revision,data,deleted) values (${kind},${record.id},${record.revision},${tx.json(record as never)},false)
      on conflict (kind,id) do update set revision=excluded.revision,data=excluded.data,deleted=false,updated_at=now()`;
  }
  /** Bounded transport batches; callers retain transaction and domain validation ownership. */
  async saveMany(kind: string, records: readonly StoredRecord[], tx: Transaction) {
    for (const record of records) this.parse(kind, record);
    for (let offset = 0; offset < records.length; offset += 200) {
      const rows = records.slice(offset, offset + 200).map((record) => ({
        kind,
        id: record.id,
        revision: record.revision,
        data: tx.json(record as never),
        deleted: false,
      }));
      await tx`insert into ${tx(this.schema + '.records')} ${tx(rows, 'kind', 'id', 'revision', 'data', 'deleted')}
        on conflict (kind,id) do update set revision=excluded.revision,data=excluded.data,deleted=false,updated_at=now()`;
    }
  }
  async storedUsage(tx: Transaction, excludeFromCount: string[] = []) {
    const [usage] = await tx<{ count: number; bytes: string }[]>`
      select count(*) filter (where kind <> all(${excludeFromCount}::text[]))::int as count,
             coalesce(sum(octet_length(data::text)), 0)::text as bytes
      from ${tx(this.schema + '.records')}`;
    return { entityCount: usage!.count, serializedBytes: Number(usage!.bytes) };
  }
  async removeMany(kind: string, ids: readonly string[], tx: Transaction) {
    for (let offset = 0; offset < ids.length; offset += 200)
      await tx`update ${tx(this.schema + '.records')} set deleted=true,revision=revision+1,updated_at=now() where kind=${kind} and id=any(${ids.slice(offset, offset + 200)})`;
  }
  async remove(kind: string, id: string, tx: Transaction) {
    await tx`update ${tx(this.schema + '.records')} set deleted=true,revision=revision+1,updated_at=now() where kind=${kind} and id=${id}`;
  }
}
