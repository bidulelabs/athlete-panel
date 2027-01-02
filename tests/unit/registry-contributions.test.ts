import { registry } from '../../instance/registry.metadata';
import { manifestSchema, validateComposition } from '../../packages/plugin-sdk/src';
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { hostMigrationFiles } from '../../packages/host/src/migration-files';
import { execFileSync } from 'node:child_process';
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
it('bundles managed contributions until omitted from the reviewed build', () => {
  const root = mkdtempSync(join(tmpdir(), 'athlete-registry-'));
  roots.push(root);
  const composition = JSON.parse(readFileSync('instance/composition.json', 'utf8'));
  const copy = (file: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(file, join(root, file));
  };
  for (const file of hostMigrationFiles) copy(file);
  for (const entry of composition.plugins) {
    copy(`${entry.path}/manifest.json`);
    const manifest = JSON.parse(readFileSync(`${entry.path}/manifest.json`, 'utf8'));
    for (const migration of manifest.migrations ?? []) copy(`${entry.path}/${migration}`);
  }
  mkdirSync(join(root, 'instance'), { recursive: true });
  const generate = () => {
    writeFileSync(join(root, 'instance/composition.json'), JSON.stringify(composition));
    execFileSync(
      process.execPath,
      ['--import', import.meta.resolve('tsx'), resolve('scripts/registry.ts')],
      {
        cwd: root,
        stdio: 'pipe',
        env: { ...process.env, ATHLETE_PANEL_INSTANCE_PATH: 'instance/composition.json' },
      },
    );
    return readFileSync(join(root, 'instance/registry.client.ts'), 'utf8');
  };
  const enabled = generate();
  const exporter = composition.plugins.find(
    (entry: { path: string }) => entry.path === 'personal-plugins/cycling-zwo-export',
  );
  expect(exporter.enabled).toBe(false);
  expect(enabled).toContain('../personal-plugins/cycling-zwo-export/client');
  expect(enabled).toContain('"kind":"workout-actions","title":"Zwift workout"');
  expect(enabled).toContain('"kind":"plugin-settings","title":"Zwift export guide"');
  expect(enabled).not.toMatch(
    /import Page\d+,\s*\{ contributions as Contributions\d+ \} from '\.\.\/personal-plugins\/cycling-zwo-export\/client'/,
  );
  const validators = () =>
    readFileSync(join(root, 'instance/registry.workout-validators.ts'), 'utf8');
  expect(validators()).toContain('../personal-plugins/cycling-zwo-export/validator');
  composition.plugins = composition.plugins.filter(
    (entry: { path: string }) => entry.path !== exporter.path,
  );
  expect(generate()).not.toContain('cycling-zwo-export');
  expect(validators()).not.toContain('cycling-zwo-export');
  composition.plugins.push(exporter);
  expect(
    composition.plugins.some((entry: { path: string }) => entry.path.includes('cycling-sleep')),
  ).toBe(false);
  const printable = composition.plugins.find(
    (entry: { path: string }) => entry.path === 'personal-plugins/printable-training-week',
  );
  expect(printable.enabled).toBe(false);
  expect(enabled).toContain('../personal-plugins/printable-training-week/client');
  composition.plugins = composition.plugins.filter(
    (entry: { path: string }) => entry.path !== printable.path,
  );
  expect(generate()).not.toContain('printable-training-week');
  const trainer = composition.plugins.find(
    (entry: { path: string }) => entry.path === 'personal-plugins/trainer-control',
  );
  expect(trainer.enabled).toBe(false);
  expect(enabled).toContain('../personal-plugins/trainer-control/client');
  expect(enabled).toContain('"path":"/trainer","title":"Trainer","icon":"Bike"');
  expect(enabled).toContain('"kind":"workout-actions","title":"Smart trainer"');
  expect(enabled).toContain('"kind":"plugin-settings","title":"Smart trainer guide"');
  const coros = composition.plugins.find(
    (entry: { path: string }) => entry.path === 'plugins/coros',
  );
  expect(coros.enabled).toBe(false);
  expect(enabled).toContain('../plugins/coros/client');
  coros.enabled = true;
  expect(generate()).toContain('../plugins/coros/client');
  coros.enabled = false;
  composition.plugins = composition.plugins.filter(
    (entry: { path: string }) => entry.path !== trainer.path,
  );
  expect(generate()).not.toContain('trainer-control');
  expect(enabled).toContain('../plugins/garmin/client');
  expect(enabled).toContain('"kind":"onboarding"');
  composition.plugins = composition.plugins.filter(
    (entry: { path: string }) => entry.path !== 'plugins/garmin',
  );
  const disabled = generate();
  expect(disabled).not.toContain('../plugins/garmin/client');
  expect(disabled).toContain('Apple Health connection');
  expect(disabled).toContain('"kind":"activity-detail"');
  expect(disabled).toContain('"heart-rate-zones"');
  expect(disabled).not.toContain('Garmin connection');
  expect(disabled).not.toContain('"import-controls"');
  expect(disabled).toContain('"zwo-guide"');
  expect(disabled).toContain('../plugins/athlete/client');
  composition.plugins = composition.plugins.filter(
    (entry: { path: string }) =>
      !['plugins/apple-health', 'plugins/coros', 'plugins/igpsport'].includes(entry.path),
  );
  const withoutProviders = generate();
  expect(withoutProviders).not.toContain('"kind":"onboarding"');
  expect(withoutProviders).not.toContain('"kind":"activity-detail"');
  expect(withoutProviders).not.toContain('../plugins/apple-health/client');
  expect(withoutProviders).toContain('../plugins/activity-records/client');
});

it('rejects a prior provider version for the new public interfaces while retaining 1.0 extensions', () => {
  const manifests = registry.map((entry) => manifestSchema.parse(entry.manifest));
  const enabled = registry.filter((entry) => entry.enabled).map((entry) => entry.manifest.id);
  expect(() => validateComposition(manifests, enabled)).not.toThrow();
  const older = manifests.map((manifest) =>
    manifest.id === 'training' ? { ...manifest, version: '1.0.0' } : manifest,
  );
  expect(() => validateComposition(older, enabled)).toThrow(/Unsatisfied dependency/);
});

it.each(['2.1.0', '2.2.1'])(
  'rejects Activity Records %s for Calendar activity details',
  (version) => {
    const enabled = ['training', 'athlete', 'activity-records', 'calendar'];
    const manifests = registry
      .filter(({ manifest }) => enabled.includes(manifest.id))
      .map(({ manifest }) => manifestSchema.parse(manifest));
    const older = manifests.map((manifest) =>
      manifest.id === 'activity-records' ? { ...manifest, version } : manifest,
    );
    expect(() => validateComposition(manifests, enabled)).not.toThrow();
    expect(() => validateComposition(older, enabled)).toThrow(/calendar → activity-records/);
  },
);

it('loads Activity Records alone and requires its chart and lookup interfaces for Apple Health', () => {
  const required = ['training', 'activity-records'];
  const withApple = [...required, 'apple-health'];
  const manifests = registry
    .filter(({ manifest }) => withApple.includes(manifest.id))
    .map(({ manifest }) => manifestSchema.parse(manifest));
  const older = manifests.map((m) =>
    m.id === 'activity-records' ? { ...m, version: '2.3.0' } : m,
  );
  expect(() => validateComposition(older, required)).not.toThrow();
  expect(() => validateComposition(manifests, withApple)).not.toThrow();
  expect(() => validateComposition(older, withApple)).toThrow(
    /Unsatisfied dependency apple-health → activity-records/,
  );
});

it('keeps cycling power out of a build that leaves it out, and Charts whole without it', () => {
  const manifests = registry.map((entry) => manifestSchema.parse(entry.manifest));
  const enabled = registry.filter((entry) => entry.enabled).map((entry) => entry.manifest.id);
  expect(enabled).toContain('cycling-power');
  const cyclingPower = manifests.find((manifest) => manifest.id === 'cycling-power')!;
  // The whole point of the split: an instance that wants power on the run and not on the
  // bike leaves this plugin out, and the page that hosted its tab still composes.
  expect(cyclingPower.required).toBe(false);
  expect(cyclingPower.slots).toEqual([
    { id: 'section', kind: 'charts-section', title: 'Cycling power' },
  ]);
  expect(cyclingPower.dependencies.charts).toBeDefined();
  const withoutIt = enabled.filter((id) => id !== 'cycling-power');
  expect(() => validateComposition(manifests, withoutIt)).not.toThrow();
  expect(withoutIt).toContain('charts');
  // Charts, on the other hand, hosts the slot: its own section cannot be left without it.
  expect(() =>
    validateComposition(
      manifests,
      enabled.filter((id) => id !== 'charts'),
    ),
  ).toThrow(/cycling-power → charts/);
});
