import { readFile, writeFile } from 'node:fs/promises';
import { closeDatabase, transaction } from '../packages/host/src/db';
import { registry } from '../instance/registry.metadata';
import { manifestSchema, validatePluginBuild, type Composition } from '../packages/plugin-sdk/src';

if (process.argv[2] !== 'stage')
  throw new Error(
    'Use pnpm plugins stage to copy deployment requests into the candidate composition.',
  );

try {
  await transaction(
    async (tx) => {
      const rows = await tx<
        { key: string; value: Record<string, boolean> }[]
      >`select key,value from host.settings where key in ('desiredPlugins','stagedPlugins')`;
      const desired = rows.find((row) => row.key === 'desiredPlugins')?.value ?? {};
      const staged = rows.find((row) => row.key === 'stagedPlugins')?.value ?? {};
      const file = 'instance/composition.json';
      const composition: Composition = JSON.parse(await readFile(file, 'utf8'));
      const enabledIds: string[] = [];
      let hasRequest = false;
      for (const entry of composition.plugins) {
        const current = registry.find((plugin) => plugin.path === entry.path);
        if (!current)
          throw new Error(
            `The installed release cannot stage unknown plugin ${entry.path}. Prepare its reviewed composition manually.`,
          );
        const { id, activation } = current.manifest;
        if (current.manifest.required) {
          // A stale request would invalidate the next change before the candidate migrates.
          delete desired[id];
          delete staged[id];
        } else if (activation === 'deployment' && Object.hasOwn(desired, id)) {
          entry.enabled = desired[id]!;
          hasRequest = true;
          if (entry.enabled === current.enabled) {
            delete staged[id];
            delete desired[id];
          } else staged[id] = entry.enabled;
        }
        if (entry.enabled) enabledIds.push(id);
      }
      if (!hasRequest) throw new Error('No deployment requests to stage.');
      validatePluginBuild(
        registry
          .filter(
            (entry) =>
              entry.manifest.required || composition.plugins.some((p) => p.path === entry.path),
          )
          .map((entry) => manifestSchema.parse(entry.manifest)),
        enabledIds,
      );
      // The operator may bind-mount this single file. Record the copy only after the write succeeds.
      await writeFile(file, JSON.stringify(composition, null, 2) + '\n');
      await tx`update host.settings set value=${tx.json(desired)} where key='desiredPlugins'`;
      await tx`insert into host.settings(key,value) values ('stagedPlugins',${tx.json(staged)}) on conflict(key) do update set value=excluded.value`;
    },
    { allowMaintenance: true },
  );
  console.log('Staged composition written. Build and rehearse the upgrade before activation.');
} finally {
  await closeDatabase();
}
