import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { historicalRecord, type HistoryScope } from '@athlete-panel/contracts';
import { reviewTrainingWeek, reviewWindow } from '../../plugins/training/weekly-review';
import { runAgentCli, savePrivateFile } from '../../scripts/lib/agent-client';

const scope: HistoryScope = {
  weekStartsOn: 1,
  from: '2026-03-23',
  to: '2026-03-29',
  categories: ['activities', 'training'],
  includeNotes: false,
};
const range = reviewWindow(scope.from!, scope)!;
it('keeps moved work, explicit rest, skips, missing measurements and uncertain duplicates separate', () => {
  const workout = (id: string, data: Record<string, unknown>) =>
    historicalRecord('workouts', id, scope.from!, {
      sport: 'running',
      scheduledDate: scope.from,
      durationSeconds: 3600,
      ...data,
    });
  const result = reviewTrainingWeek(
    range,
    '2026-03-30',
    scope,
    [
      workout('skip', {
        completionStatus: 'skipped',
        completionSource: 'manual',
        performedDate: scope.from,
        actualDurationSeconds: 900,
      }),
      workout('rest', { kind: 'rest', scheduledDate: '2026-03-24' }),
      workout('another-rest', { kind: 'rest', scheduledDate: '2026-03-24' }),
      workout('moved', {
        scheduledDate: '2026-03-22',
        performedDate: '2026-03-26',
        completionSource: 'manual',
        completionStatus: 'partial',
        actualDurationSeconds: 1200,
      }),
      workout('later', {
        scheduledDate: '2026-03-25',
        performedDate: '2026-03-30',
        completionSource: 'manual',
        completionStatus: 'completed',
      }),
    ],
    [
      historicalRecord('activities', 'unlinked', '2026-03-26', {
        revision: 1,
        sport: 'running',
        durationSeconds: 999,
      }),
      historicalRecord('activities', 'unlinked', '2026-03-26', {
        revision: 2,
        sport: 'running',
        durationSeconds: null,
        distanceMeters: 0,
      }),
    ],
  );
  expect(result.restDates).toEqual(['2026-03-24']);
  expect(result.basis.daysWithoutRecords).toEqual(['2026-03-27', '2026-03-28', '2026-03-29']);
  expect(result.basis).toMatchObject({
    skipped: 1,
    possibleDuplicateWorkoutIds: ['moved'],
    planned: { sessions: 2, durationSeconds: { value: 7200 } },
    actual: {
      sessions: 2,
      durationSeconds: { value: 1200, knownCount: 1, missingCount: 1 },
      distanceMeters: { value: 0, knownCount: 1, missingCount: 1 },
    },
  });
  expect(result.recordedSessions.map((s) => s.id)).toEqual(['moved', 'unlinked']);
  expect(result.recordedSessions[1]).toMatchObject({ workoutId: null });
});
const guide = resolve('.agents/skills/athlete-panel-training-coaching/references/weekly-review.md');
it('routes both entry points and adapters to one weekly sequence, with a hard stop before changes', async () => {
  for (const root of ['.agents', '.claude'])
    for (const name of ['coaching', 'planning']) {
      const file = resolve(root, 'skills/athlete-panel-training-' + name, 'SKILL.md');
      const links = [...(await readFile(file, 'utf8')).matchAll(/\]\(([^)]+)\)/g)];
      expect(links.map(([, path]) => resolve(dirname(file), path))).toContain(guide);
    }
  const [reads, edits] = (await readFile(guide, 'utf8')).split(
    '## Only for an explicit adjustment',
  );
  const steps = (part: string) =>
    [...part.matchAll(/`([a-z][a-z-]*(?: [^`\n]+)?)`/g)]
      .map(([, s]) => s)
      .filter((s) =>
        /^(?:history |weekly-review |objectives |race-history |coaching-history$|context$|propose )/.test(
          s,
        ),
      );
  expect(steps(reads)).toEqual([
    'history discover',
    'weekly-review --file week.json',
    'history summary --period week --from FROM --to TO',
    'history records --category workouts --from FROM --to TO',
    'history records --category activities --from FROM --to TO',
    'history context',
    'coaching-history',
    'race-history --file races.json',
    'objectives --file phase.json',
    'objectives --file phase.json',
    'weekly-review --file week.json',
    'history discover',
    'history discover --restart',
  ]);
  expect(reads).toContain('Stop on advice alone');
  for (const field of [
    'planning.objectives.read',
    'phaseRevision',
    'objectiveRevision',
    'source.ref.sourceRevision',
    'reviewFrom',
    'reviewDate',
    'withheld',
    'qualitative',
  ])
    expect(reads).toContain(field);
  expect(edits).toContain('stale_objective');
  expect(steps(edits)).toEqual([
    'objectives --file phase.json',
    'weekly-review --file week.json',
    'context',
    'propose --check --file proposal.json',
    'propose --file proposal.json',
  ]);
});
it('sends one scoped POST for the read and rejects unsupported filters before contacting the instance', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'weekly-'));
  const config = join(dir, 'agent.json'),
    file = join(dir, 'week.json'),
    out = join(dir, 'review.json');
  const url = 'https://training.example',
    token = 'A'.repeat(43);
  const fetch = vi.fn(async () => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('ATHLETE_PANEL_AGENT_CONFIG', config);
  try {
    await savePrivateFile(config, JSON.stringify({ url, token }));
    const args = ['weekly-review', '--file', file, '--out', out];
    await writeFile(file, '{"week":"last","includeNotes":true}');
    await expect(runAgentCli(args)).rejects.toThrow();
    const body = '{"multisport":true,"week":"last","planningWeek":"current"}';
    await writeFile(file, body);
    await expect(runAgentCli([...args, '--from', '2026-01-01'])).rejects.toThrow();
    await runAgentCli(args);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      url + '/api/agent/weekly-review',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer ' + token }),
        body,
      }),
    );
  } finally {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
});
it('keeps sport questions read-only until a separate, evidence-bound request', async () => {
  const path = join(dirname(guide), 'multisport-load.md');
  for (const root of ['.agents', '.claude'])
    for (const name of ['coaching', 'planning']) {
      const file = resolve(root, 'skills/athlete-panel-training-' + name, 'SKILL.md');
      const links = [...(await readFile(file, 'utf8')).matchAll(/\]\(([^)]+)\)/g)];
      expect(links.map(([, link]) => resolve(dirname(file), link))).toContain(path);
    }
  const [read, edit] = (await readFile(path, 'utf8')).split('## Only for a requested change');
  expect(read).toMatch(/history discover.*weekly-review --file week.json.*"multisport":true/s);
  expect(read).toMatch(/includePerformedExercises.*includeFollowUp.*Advice alone ends here/s);
  expect(read).not.toContain('propose --');
  expect(edit).toMatch(
    /context.*weeklyEvidence.*contextDigest.*expectedRevision.*propose --check.*weekly.sports.*propose --file.*stale_weekly_evidence/s,
  );
});
