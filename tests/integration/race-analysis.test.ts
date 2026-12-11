import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { courseWaypointsSchema, raceAnalysisSchema } from '@athlete-panel/contracts';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { isolatedDatabaseUrl } from '../support/test-database';
import {
  analysis,
  upload,
  settings,
  updateReference,
  removeReference,
} from '../../plugins/race-analysis/service';
import plugin from '../../plugins/race-analysis/server';
import { endsOf, fixedSectionEnds } from '../../plugins/race-analysis/section-layout';
import {
  courseRace,
  courseRaceId,
  syntheticGpx,
  profileGpx,
  courseReferences,
} from '../fixtures/race-analysis';

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  const sql = connection();
  await sql`truncate race_analysis.reference_efforts,race_analysis.courses,race_analysis.assets,training.records,host.idempotency cascade`;
  const race = courseRace();
  await sql`insert into training.records(kind,id,revision,data) values('event',${race.id},1,${sql.json(race)})`;
});
afterAll(closeDatabase);
const input = (expectedRevision = 0) => ({
  raceId: courseRaceId,
  expectedRevision,
  idempotencyKey: randomUUID(),
});
const file = (options: Parameters<typeof syntheticGpx>[0] = {}) => ({
  name: 'alpine-trail.gpx',
  bytes: Buffer.from(syntheticGpx(options)),
});
const load = () => analysis({ raceId: courseRaceId });
const saveTerrain = async (
  expectedRevision: number,
  terrain: number,
  levelAtPosition: Record<number, number> = {},
) => {
  const { sections } = await load();
  return settings({
    ...input(expectedRevision),
    terrain,
    sections: endsOf(sections),
    sectionTerrain: Object.fromEntries(
      Object.entries(levelAtPosition).map(([position, level]) => [
        sections[Number(position)]!.id,
        level,
      ]),
    ),
  });
};

it('stores the original file and one active course without editing the Training race', async () => {
  expect((await load()).course).toBeNull();
  const result = await upload(file(), { ...input(), purpose: 'course' });
  const value = await load();
  expect(raceAnalysisSchema.parse(value)).toEqual(value);
  expect(value.revision).toBe(1);
  expect(value.course?.id).toBe(result.assetId);
  const [stored] =
    await connection()`select source from race_analysis.assets where id=${result.assetId!}`;
  expect(Buffer.from(stored!.source)).toEqual(file().bytes);
  const [event] = await connection()`select data from training.records where id=${courseRaceId}`;
  expect(event!.data).toEqual(courseRace());
});
it('retains the previous course and reference evidence when a replacement fails', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  await upload(file({ seconds: 23000 }), {
    ...input(1),
    purpose: 'reference',
    title: 'Synthetic reference',
    terrain: 3,
    durationSeconds: null,
  });
  const before = await load();
  await expect(
    upload(
      { name: 'broken.gpx', bytes: Buffer.from('<gpx>bad') },
      { ...input(2), purpose: 'course' },
    ),
  ).rejects.toThrow();
  expect(await load()).toEqual(before);
  await expect(upload(file({ km: 43 }), { ...input(1), purpose: 'course' })).rejects.toThrow(
    /changed/,
  );
  expect(await load()).toEqual(before);
});
it('rolls back a replacement that fails after inserting its new asset', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  await upload(file({ seconds: 23000 }), {
    ...input(1),
    purpose: 'reference',
    title: 'Synthetic reference',
    terrain: 3,
    durationSeconds: null,
  });
  const before = await load();
  const sql = connection();
  const assets = await sql`select id from race_analysis.assets order by id`;
  const receipts = await sql`select * from host.idempotency order by key`;
  await sql`create function race_analysis.reject_test_update() returns trigger language plpgsql as $$ begin raise exception 'synthetic write failure'; end $$`;
  await sql`create trigger reject_test_update before update on race_analysis.courses for each row execute function race_analysis.reject_test_update()`;
  try {
    await expect(upload(file({ km: 43 }), { ...input(2), purpose: 'course' })).rejects.toThrow(
      /synthetic write failure/,
    );
    expect(await load()).toEqual(before);
    expect(await sql`select id from race_analysis.assets order by id`).toEqual(assets);
    expect(await sql`select * from host.idempotency order by key`).toEqual(receipts);
  } finally {
    await sql`drop trigger reject_test_update on race_analysis.courses`;
    await sql`drop function race_analysis.reject_test_update()`;
  }
});
it('preserves the complete analysis and assets when the reference limit rejects an upload', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  await upload(file({ seconds: 23000 }), {
    ...input(1),
    purpose: 'reference',
    title: 'Synthetic reference',
    terrain: 3,
    durationSeconds: null,
  });
  const sql = connection();
  await sql`insert into race_analysis.reference_efforts(id,race_id,asset_id,title,duration_seconds,duration_source,terrain)
    select gen_random_uuid(),r.race_id,r.asset_id,'Synthetic limit fixture ' || n,r.duration_seconds,r.duration_source,r.terrain
    from race_analysis.reference_efforts r cross join generate_series(1,19) as n`;
  const before = await load();
  const assets = await sql`select id from race_analysis.assets order by id`;
  await expect(
    upload(file({ seconds: 24000 }), {
      ...input(2),
      purpose: 'reference',
      title: 'One too many',
      terrain: 3,
      durationSeconds: null,
    }),
  ).rejects.toThrow(expect.objectContaining({ code: 'reference_limit' }));
  expect(await load()).toEqual(before);
  expect(await sql`select id from race_analysis.assets order by id`).toEqual(assets);
});
it('rejects implausibly fast imported or entered times without changing saved evidence', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  const before = await load();
  const reference = {
    purpose: 'reference' as const,
    title: 'Synthetic reference',
    terrain: 3,
    durationSeconds: null,
  };
  for (const durationSeconds of [null, 312]) {
    await expect(
      upload(file({ km: 36, seconds: 312 }), { ...input(1), ...reference, durationSeconds }),
    ).rejects.toThrow(/time in minutes/);
    expect(await load()).toEqual(before);
  }
  await upload(file({ km: 36, seconds: 18720 }), { ...input(1), ...reference });
  const saved = await load();
  await expect(
    updateReference({
      ...input(2),
      id: saved.references[0]!.id,
      title: 'Typo',
      terrain: 3,
      durationSeconds: 312,
    }),
  ).rejects.toThrow(/time in minutes/);
  expect(await load()).toEqual(saved);
});
it('retries an upload idempotently and refuses stale or conflicting writes', async () => {
  const request = { ...input(), purpose: 'course' as const };
  const first = await upload(file(), request);
  expect(await upload(file(), request)).toEqual(first);
  expect(
    (await connection()`select count(*)::int as count from race_analysis.assets`)[0]!.count,
  ).toBe(1);
  await expect(upload(file({ km: 43 }), request)).rejects.toThrow(/different content/);
  await expect(upload(file({ km: 43 }), { ...input(), purpose: 'course' })).rejects.toThrow(
    /changed/,
  );
  expect((await load()).revision).toBe(1);
});
it('replaces atomically, resets course-specific overrides and keeps references and originals', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  await saveTerrain(1, 4, { 0: 5 });
  await upload(file({ km: 32, seconds: 15000 }), {
    ...input(2),
    purpose: 'reference',
    title: 'Past trail',
    durationSeconds: null,
    terrain: 3,
  });
  const before = await load();
  await upload(file({ km: 44 }), { ...input(3), purpose: 'course' });
  const after = await load();
  expect(after.revision).toBe(4);
  expect(after.terrain).toBe(4);
  expect(after.sectionTerrain).toEqual({});
  expect(after.course?.id).not.toBe(before.course?.id);
  expect(after.references).toEqual(before.references);
  expect(
    (await connection()`select count(*)::int as count from race_analysis.assets`)[0]!.count,
  ).toBe(3);
});
it('creates personal estimates, independent comparisons and editable missing-time references', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  let revision = 1;
  for (const ref of courseReferences) {
    await upload(file(ref), {
      ...input(revision++),
      purpose: 'reference',
      title: ref.title,
      durationSeconds: null,
      terrain: 3,
    });
  }
  const value = await load();
  expect(value.estimate?.referenceCount).toBe(4);
  expect(value.references.every((ref) => ref.predictedSeconds !== null)).toBe(true);
  const ref = value.references[0]!;
  await updateReference({
    ...input(revision++),
    id: ref.id,
    title: ref.title,
    durationSeconds: null,
    terrain: 4,
  });
  expect((await load()).estimate?.referenceCount).toBe(3);
  await updateReference({
    ...input(revision++),
    id: ref.id,
    title: ref.title,
    durationSeconds: ref.durationSeconds,
    terrain: 4,
  });
  expect((await load()).references.find((r) => r.id === ref.id)?.durationSource).toBe('owner');
  await removeReference({ ...input(revision), id: ref.id });
  expect((await load()).references).toHaveLength(3);
});
it('estimates from moving time when each reference paused for 30 minutes', async () => {
  const shape = { km: 8, ascent: 400 };
  await upload(file(shape), { ...input(), purpose: 'course' });
  for (const [index, salt] of ['a', 'b', 'c'].entries())
    await upload(file({ ...shape, seconds: 3000, pauseSeconds: 1800, salt }), {
      ...input(index + 1),
      purpose: 'reference',
      title: `Paused ${salt}`,
      durationSeconds: null,
      terrain: 3,
    });
  const value = await load();
  expect(value.references.map((ref) => Math.round(ref.durationSeconds!))).toEqual([
    3000, 3000, 3000,
  ]);
  expect(Math.round(value.estimate!.seconds)).toBe(3000);
  const ref = value.references[0]!;
  await updateReference({
    ...input(4),
    id: ref.id,
    title: ref.title,
    durationSeconds: 4800,
    terrain: 3,
  });
  expect((await load()).references.find((r) => r.id === ref.id)?.durationSeconds).toBe(4800);
});
it('reads the moving time of a reference stored before it was kept, from the kept file', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  await upload(file({ km: 8, ascent: 400, seconds: 3000, pauseSeconds: 1800 }), {
    ...input(1),
    purpose: 'reference',
    title: 'Stored earlier',
    durationSeconds: null,
    terrain: 3,
  });
  const sql = connection();
  await sql`update race_analysis.assets set analysis = analysis - 'movingSeconds'`;
  await sql`update race_analysis.reference_efforts set duration_seconds = 4800`;
  const [reference] = (await load()).references;
  expect(reference!.durationSource).toBe('file');
  expect(Math.round(reference!.durationSeconds!)).toBe(3000);
});
it('reads a course stored before the climb at each point was kept, and recovers the cursor readings', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  const { points } = (await load()).course!.analysis;
  expect(points.every((point) => point.ascentSoFarMeters !== null)).toBe(true);
  expect(points.at(-1)!.ascentSoFarMeters).toBe((await load()).course!.analysis.ascentMeters);
  const sql = connection();
  const [stored] = await sql`select analysis from race_analysis.assets`;
  await sql`update race_analysis.assets set analysis = ${sql.json({
    ...stored!.analysis,
    points: stored!.analysis.points.map((point: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(point).filter(([key]) => !key.endsWith('SoFarMeters'))),
    ),
  })}`;
  const readBack = (await load()).course!.analysis;
  expect(readBack.points).toHaveLength(points.length);
  expect(readBack.points).toEqual(points);
  expect(readBack.ascentMeters).toBe(stored!.analysis.ascentMeters);
});
it('reads a course stored with 5 km sections as a fixed layout and works out its climbing', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  expect((await load()).course!.analysis.sectionLayout).toBe('terrain');
  const sql = connection();
  const [stored] = await sql`select analysis from race_analysis.assets`;
  const distanceMeters = stored!.analysis.distanceMeters;
  const fiveKmEnds = fixedSectionEnds(distanceMeters, randomUUID);
  const storedBeforeEditing = {
    ...stored!.analysis,
    points: stored!.analysis.points.map((point: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(point).filter(([key]) => !key.endsWith('SoFarMeters'))),
    ),
    sections: fiveKmEnds.map(({ toMeters }, index) => ({
      index,
      fromMeters: index * 5000,
      toMeters,
      ascentMeters: 260,
      descentMeters: 260,
    })),
  };
  delete storedBeforeEditing.sectionLayout;
  await sql`update race_analysis.assets set analysis = ${sql.json(storedBeforeEditing)}`;
  await sql`update race_analysis.courses set sections = ${sql.json(fiveKmEnds)}`;
  const value = await load();
  expect(value.course!.analysis.sectionLayout).toBe('fixed');
  expect(value.sections).toHaveLength(9);
  expect(value.sections.reduce((sum, section) => sum + section.ascentMeters!, 0)).toBeCloseTo(
    value.course!.analysis.ascentMeters!,
  );
  await saveTerrain(1, 3, { 8: 5 });
  expect((await load()).sectionTerrain).toEqual({ [fiveKmEnds[8]!.id]: 5 });
  await expect(
    settings({
      ...input(2),
      terrain: 3,
      sections: endsOf(value.sections),
      sectionTerrain: { [randomUUID()]: 5 },
    }),
  ).rejects.toThrow(/sections changed/);
});
it('keeps the short hills of a long course stored before sections could be edited', async () => {
  await upload(
    {
      name: 'long-course.gpx',
      bytes: Buffer.from(
        profileGpx(
          [
            [0, 500],
            [350, 500],
          ],
          {
            noiseMeters: 0.2,
            bumps: [{ fromKm: 100, toKm: 101, amplitudeMeters: 12, periodKm: 0.3 }],
          },
        ),
      ),
    },
    { ...input(), purpose: 'course' },
  );
  const sql = connection();
  const [stored] = await sql`select analysis from race_analysis.assets`;
  const storedBeforeEditing = {
    ...stored!.analysis,
    points: stored!.analysis.points.map((point: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(point).filter(([key]) => !key.endsWith('SoFarMeters'))),
    ),
  };
  await sql`update race_analysis.assets set analysis = ${sql.json(storedBeforeEditing)}`;
  const { course, sections } = await load();
  expect(course!.analysis.points.length).toBeLessThan(course!.analysis.pointCount / 5);
  expect(course!.analysis.ascentMeters).toBeGreaterThan(100);
  expect(sections.reduce((sum, section) => sum + section.ascentMeters!, 0)).toBeCloseTo(
    course!.analysis.ascentMeters!,
    1,
  );
  expect(sections.reduce((sum, section) => sum + section.descentMeters!, 0)).toBeCloseTo(
    course!.analysis.descentMeters!,
    1,
  );
});
it('gives a course stored before sections could be edited the ends and terrain of its 5 km sections', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  const sql = connection();
  const [stored] = await sql`select analysis from race_analysis.assets`;
  const fiveKmSections = fixedSectionEnds(stored!.analysis.distanceMeters, randomUUID).map(
    ({ toMeters }, index) => ({
      index,
      fromMeters: index * 5000,
      toMeters,
      ascentMeters: 260,
      descentMeters: 260,
    }),
  );
  await sql`update race_analysis.assets set analysis = jsonb_set(analysis, '{sections}', ${sql.json(fiveKmSections)})`;
  await sql`update race_analysis.courses set section_terrain = ${sql.json({ '2': 4, '8': 5 })}`;
  await sql`alter table race_analysis.courses drop column sections`;
  await sql.unsafe(await readFile('plugins/race-analysis/migrations/002-section-ends.sql', 'utf8'));
  const { sections, sectionTerrain } = await load();
  expect(sections.map((section) => section.toMeters)).toEqual(
    fiveKmSections.map((section) => section.toMeters),
  );
  expect(new Set(sections.map((section) => section.id)).size).toBe(9);
  expect(sectionTerrain).toEqual({ [sections[2]!.id]: 4, [sections[8]!.id]: 5 });
});
it('saves the ends of the sections, keeps them when a reference changes and resets them with a new course', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  const suggested = await load();
  expect(suggested.sections.map((section) => section.toMeters)).toEqual(
    suggested.course!.analysis.sections.map((section) => section.toMeters),
  );
  const finish = suggested.course!.analysis.distanceMeters;
  const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
  await settings({
    ...input(1),
    terrain: 3,
    sections: [
      { id: first, toMeters: 4130 },
      { id: second, toMeters: 21000 },
      { id: third, toMeters: finish },
    ],
    sectionTerrain: { [second]: 5 },
  });
  const saved = await load();
  expect(
    saved.sections.map((section) => [section.id, section.fromMeters, section.toMeters]),
  ).toEqual([
    [first, 0, 4130],
    [second, 4130, 21000],
    [third, 21000, finish],
  ]);
  expect(saved.sections.reduce((sum, section) => sum + section.ascentMeters!, 0)).toBeCloseTo(
    saved.course!.analysis.ascentMeters!,
  );
  expect(saved.sectionTerrain).toEqual({ [second]: 5 });
  expect(raceAnalysisSchema.parse(saved)).toEqual(saved);
  await upload(file({ km: 32, seconds: 15000 }), {
    ...input(2),
    purpose: 'reference',
    title: 'Past trail',
    durationSeconds: null,
    terrain: 3,
  });
  const afterReference = await load();
  expect(afterReference.sections).toEqual(saved.sections);
  expect(afterReference.sectionTerrain).toEqual(saved.sectionTerrain);
  await upload(file({ km: 44 }), { ...input(3), purpose: 'course' });
  const replaced = await load();
  expect(replaced.sections.map((section) => section.toMeters)).toEqual(
    replaced.course!.analysis.sections.map((section) => section.toMeters),
  );
  expect(replaced.sections.map((section) => section.id)).not.toContain(first);
  expect(replaced.sectionTerrain).toEqual({});
});
it.each([
  [
    'ends that stop before the finish',
    (finish: number) => [{ toMeters: 4000 }, { toMeters: finish - 1 }],
  ],
  [
    'ends that go past the finish',
    (finish: number) => [{ toMeters: 4000 }, { toMeters: finish + 1 }],
  ],
  [
    'a section of zero length',
    (finish: number) => [{ toMeters: 4000 }, { toMeters: 4000 }, { toMeters: finish }],
  ],
  [
    'ends that go backwards',
    (finish: number) => [{ toMeters: 9000 }, { toMeters: 4000 }, { toMeters: finish }],
  ],
  ['no section at all', () => []],
  [
    'more sections than a course holds',
    (finish: number) =>
      Array.from({ length: 201 }, (_, index) => ({ toMeters: ((index + 1) * finish) / 201 })),
  ],
])('refuses to save %s and keeps the saved sections', async (_name, endsFor) => {
  await upload(file(), { ...input(), purpose: 'course' });
  const before = await load();
  const finish = before.course!.analysis.distanceMeters;
  await expect(
    settings({
      ...input(1),
      terrain: 3,
      sections: endsFor(finish).map((end) => ({ id: randomUUID(), ...end })),
      sectionTerrain: {},
    }),
  ).rejects.toThrow();
  expect(await load()).toEqual(before);
});
it('refuses two sections that share an id and sections saved against an older version', async () => {
  await upload(file(), { ...input(), purpose: 'course' });
  const before = await load();
  const finish = before.course!.analysis.distanceMeters;
  const id = randomUUID();
  await expect(
    settings({
      ...input(1),
      terrain: 3,
      sections: [
        { id, toMeters: 4000 },
        { id, toMeters: finish },
      ],
      sectionTerrain: {},
    }),
  ).rejects.toThrow(/own identity/);
  await expect(
    settings({
      ...input(0),
      terrain: 3,
      sections: endsOf(before.sections),
      sectionTerrain: {},
    }),
  ).rejects.toThrow(/changed/);
  expect(await load()).toEqual(before);
});
it('does not double-count duplicate files or accept section overrides outside the active course', async () => {
  const reference = {
    purpose: 'reference' as const,
    title: 'Reference',
    durationSeconds: 16000,
    terrain: 3,
  };
  await upload(file(), { ...input(), ...reference });
  await expect(upload(file(), { ...input(1), ...reference })).rejects.toThrow(/already included/);
  await upload(file(), { ...input(1), purpose: 'course' });
  const { sections } = await load();
  await expect(
    settings({
      ...input(2),
      terrain: 3,
      sections: endsOf(sections),
      sectionTerrain: { [randomUUID()]: 2 },
    }),
  ).rejects.toThrow(/sections changed/);
  expect((await load()).revision).toBe(2);
});
it('requires an existing race and owner context; deleting the race does not leak retained courses', async () => {
  await expect(
    plugin.operations.analysis({ raceId: courseRaceId }, { actor: 'agent' }),
  ).rejects.toThrow(/owner/);
  await expect(
    plugin.uploads.track.handle(file(), { ...input(), purpose: 'course' }, { actor: 'agent' }),
  ).rejects.toThrow(/owner/);
  await upload(file(), { ...input(), purpose: 'course' });
  await connection()`update training.records set deleted=true where id=${courseRaceId}`;
  await expect(load()).rejects.toThrow(/no longer available/);
  await expect(upload(file(), { ...input(1), purpose: 'course' })).rejects.toThrow(
    /no longer available/,
  );
  expect(
    (await connection()`select count(*)::int as count from race_analysis.assets`)[0]!.count,
  ).toBe(1);
});
const readWaypoints = (actor: 'owner' | 'agent' = 'owner') =>
  plugin.operations['course-waypoints']({ raceId: courseRaceId }, { actor });
it('reads the waypoints of the active course from its kept file for the owner only', async () => {
  await expect(readWaypoints()).resolves.toEqual({ waypoints: [] });
  await upload(file({ waypointNames: ['Aid One', 'Aid Two'] }), { ...input(), purpose: 'course' });
  const { waypoints } = courseWaypointsSchema.parse(await readWaypoints());
  expect(waypoints.map(({ name }) => name)).toEqual(['Aid One', 'Aid Two']);
  expect(waypoints[0]!.distanceMeters).toBeGreaterThan(13000);
  expect(waypoints[0]!.distanceMeters).toBeLessThan(15000);
  expect(waypoints[1]!.distanceMeters).toBeGreaterThan(27000);
  await expect(readWaypoints('agent')).rejects.toThrow(/owner/);
  await upload(file({ waypointNames: ['Replaced'] }), { ...input(1), purpose: 'course' });
  expect((await readWaypoints()) as unknown).toMatchObject({ waypoints: [{ name: 'Replaced' }] });
  await upload(file({ salt: 'none' }), { ...input(2), purpose: 'course' });
  await expect(readWaypoints()).resolves.toEqual({ waypoints: [] });
  expect((await load()).revision).toBe(3);
});
it('does not read waypoints of a race that is gone', async () => {
  await upload(file({ waypointNames: ['Aid One'] }), { ...input(), purpose: 'course' });
  await connection()`update training.records set deleted=true where id=${courseRaceId}`;
  await expect(readWaypoints()).rejects.toThrow(/no longer available/);
});
it('refuses writes during maintenance without changing the active course', async () => {
  await connection()`insert into host.settings(key,value) values('maintenance','true') on conflict(key) do update set value='true'`;
  try {
    await expect(upload(file(), { ...input(), purpose: 'course' })).rejects.toThrow(/maintenance/);
  } finally {
    await connection()`update host.settings set value='false' where key='maintenance'`;
  }
  expect((await load()).revision).toBe(0);
});
