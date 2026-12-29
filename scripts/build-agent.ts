import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { registry } from '../instance/registry.metadata';
import { agentCommandCatalog } from '../packages/contracts/src/agent-operations';
import { publicAgentContracts } from '../packages/contracts/src/agent-schemas';
import { readPackageVersion } from './lib/release-data';

const root = resolve(import.meta.dirname, '..');
const destination = join(root, 'apps/web/public/agent-setup');
const source = (path: string) => readFile(join(root, path), 'utf8');

async function bundle(version: string, managed = false) {
  const notices = await source('THIRD_PARTY_NOTICES.md');
  const catalogLicense = notices.match(
    /### `pe-st\/garmin-connect-export`[\s\S]*?```text\n([\s\S]*?)```/,
  )?.[1];
  if (!catalogLicense) throw new Error('Missing activity catalog license.');
  const licenses = [
    await source('LICENSE'),
    await source('node_modules/zod/LICENSE'),
    catalogLicense,
  ];
  const result = await build({
    absWorkingDir: root,
    entryPoints: [managed ? 'scripts/lib/agent-client.ts' : 'scripts/agent.ts'],
    minifySyntax: managed,
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node22.13',
    define: { ATHLETE_PANEL_AGENT_RELEASE: JSON.stringify(managed ? 'managed' : version) },
    banner: {
      js: `/* Athlete Panel ${managed ? 'agent protocol 1' : 'v' + version}\n${licenses.join('\n')}*/`,
    },
    metafile: true,
  });
  // This public download may only include the CLI, shared contracts and Zod.
  for (const name of Object.keys(result.metafile.inputs)) {
    if (
      !/^(scripts\/(agent|lib\/(agent-client|agent-catalog|agent-history|history-session))\.ts|packages\/contracts\/src\/.+|node_modules\/(.*\/)?zod\/.+)$/.test(
        name,
      )
    )
      throw new Error(`Unexpected agent download input: ${name}`);
  }
  for (const output of Object.values(result.metafile.outputs))
    if (output.imports.some((entry) => !entry.path.startsWith('node:')))
      throw new Error('Agent download requires an external package.');
  return result.outputFiles[0].contents;
}

async function skill(name: 'planning' | 'coaching' | 'troubleshooting' | 'threshold-tests') {
  const id = name === 'troubleshooting' || name === 'threshold-tests' ? name : `training-${name}`;
  return (await source(`.agents/skills/athlete-panel-${id}/SKILL.md`))
    .replaceAll(
      '../../../.agents/skills/athlete-panel-training-coaching/references/',
      'references/',
    )
    .replaceAll(
      '../../../docs/development.md#historical-review-and-annual-planning-commands',
      'start.md#work-within-the-approved-scope',
    )
    .replaceAll('../athlete-panel-threshold-tests/SKILL.md', 'threshold-tests.md')
    .replaceAll('../../../docs/development.md', 'start.md')
    .replaceAll('../../../docs/reference/contracts.json', 'contracts.json')
    .replaceAll(/\.\.\/\.\.\/\.\.\/packages\/contracts\/src\/(index|domain)\.ts/g, 'contracts.json')
    .replaceAll(/\.\.\/athlete-panel-training-(planning|coaching)\/SKILL.md/g, '$1.md')
    .replace(
      'Canonical CLI examples are in the development guide.',
      'See the [setup guide](start.md) for CLI examples. Replace ORIGIN with the instance origin in every command.',
    )
    .replaceAll(/pnpm agent (?:--url ORIGIN )?/g, 'node athlete-panel.mjs --url ORIGIN ')
    .replace(' (or its advanced stdin configuration path)', '')
    .replace('Canonical source: this file. Claude discovery copies are generated from it.', '');
}

async function generate() {
  const version = await readPackageVersion(root);
  const cli = await bundle(version);
  const sha256 = createHash('sha256').update(cli).digest('hex');
  const guide = (await source('scripts/agent-setup.md'))
    .replace('{{VERSION}}', version)
    .replace('{{SHA256}}', sha256);
  const contracts = publicAgentContracts();
  const coaching = await skill('coaching');
  const assets: Record<string, string | Uint8Array> = {
    'client.mjs': await bundle(version, true),
    'athlete-panel.mjs': cli,
    'cli.json': JSON.stringify({ version, sha256 }) + '\n',
    'start.md': guide,
    'managed.md': [
      '# Using the verified Athlete Panel tools',
      'Keep the trusted launcher. Run `node athlete-panel.mjs --url ORIGIN discover` before selecting a skill. Use only the local guide, contract and skill paths in that response. Reload them when the release changes. Restart affected reads when access changes. Never automatically repeat a proposal.',
      guide.slice(guide.indexOf('## Pair in the browser')),
    ].join('\n\n'),
    'planning.md': await skill('planning'),
    'coaching.md': coaching,
    'threshold-tests.md': await skill('threshold-tests'),
    'troubleshooting.md': await skill('troubleshooting'),
    'catalog.json': JSON.stringify(agentCommandCatalog()) + '\n',
    'contracts.json': JSON.stringify(contracts) + '\n',
  };

  // Publish only the Markdown references linked from the canonical coaching skill.
  await mkdir(join(destination, 'references'), { recursive: true });
  for (const [, file] of coaching.matchAll(/\]\((references\/[a-z-]+\.md)\)/g)) {
    const text = await source('.agents/skills/athlete-panel-training-coaching/' + file);
    assets[file] = text.replaceAll('../SKILL.md', '../coaching.md');
  }
  const files = Object.keys(assets)
    .sort()
    .filter((path) => !['athlete-panel.mjs', 'cli.json', 'start.md'].includes(path))
    .map((path) => {
      const bytes = Buffer.from(assets[path]!);
      return { path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    });
  const inventory = {
    format: 1,
    launcher: 1,
    protocol: 1,
    clientVersion: 1,
    node: [22, 13],
    version,
    commit: process.env.ATHLETE_PANEL_COMMIT ?? null,
    files,
  };
  assets['inventory.json'] = JSON.stringify(inventory) + '\n';
  for (const [file, contents] of Object.entries(assets)) {
    await writeFile(join(destination, file), contents);
  }
}

if (registry.some(({ enabled, manifest }) => enabled && manifest.id === 'agent-bridge'))
  await generate();
else await rm(destination, { recursive: true, force: true });
