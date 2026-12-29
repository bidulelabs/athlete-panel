import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { manifestSchema } from '../packages/plugin-sdk/src';

function formatTitleLiteral(name: string): string {
  const singleCount = (name.match(/'/g) ?? []).length;
  const doubleCount = (name.match(/"/g) ?? []).length;
  const escaped = JSON.stringify(name)
    .slice(1, -1)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e');
  if (singleCount > doubleCount) return `"${escaped}"`;
  return `'${escaped.replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
}

export async function scaffoldPlugin(root: string, id: string, name: string): Promise<string> {
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(id))
    throw new Error(
      'Use a plugin ID of 2–64 lowercase letters, digits or hyphens, starting with a letter.',
    );
  const displayName = name.trim();
  if (!displayName || name.length > 100) throw new Error('Use a plugin name of 1–100 characters.');
  const project = await realpath(root);
  const parent = resolve(project, 'personal-plugins');
  await mkdir(parent, { recursive: true });
  if ((await realpath(parent)) !== parent)
    throw new Error('The personal-plugins directory must not be a symbolic link.');
  const target = resolve(parent, id);
  const manifest = manifestSchema.parse({
    id,
    name: displayName,
    description: `${displayName} personal workspace plugin`,
    version: '0.1.0',
    hostApi: '^1.13.0',
    category: 'tools',
    sports: [],
    activation: 'live',
    dependencies: { 'activity-records': '^2.0.0' },
    client: 'client.tsx',
    routes: [{ path: `/${id}`, title: displayName }],
  });
  // mkdir without recursive and exclusive file writes refuse existing plugins, including symlinks.
  await mkdir(target);
  await writeFile(resolve(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, {
    flag: 'wx',
  });
  const title = formatTitleLiteral(displayName);
  const titleProp =
    `        title={${title}}`.length <= 100
      ? `        title={${title}}`
      : `        title={\n          ${title}\n        }`;
  const source = `'use client';

import { PageHeader, Section, useWorkspace, type PluginPageProps } from '@athlete-panel/ui';

export default function PersonalPlugin({ data }: PluginPageProps) {
  const { from, to } = useWorkspace();
  const activities = data.activities.filter(
    (activity) => activity.localDate >= from && activity.localDate <= to,
  );
  const known = activities.filter((activity) => activity.durationSeconds !== null);
  const seconds = known.reduce((total, activity) => total + (activity.durationSeconds ?? 0), 0);
  const summary = known.length
    ? \`\${Math.round(seconds / 60)} recorded minutes\`
    : activities.length
      ? 'Duration unknown'
      : '0 recorded minutes';
  return (
    <>
      <PageHeader
${titleProp}
        description="A personal view of the currently loaded training window."
      />
      <Section title="Recorded activities">
        <p>
          {summary} across {activities.length} activities.
        </p>
        {known.length < activities.length && (
          <p>{activities.length - known.length} activities have unknown duration.</p>
        )}
        {activities.length === 0 && <p>No activities are available in this window.</p>}
      </Section>
    </>
  );
}
`;
  await writeFile(resolve(target, 'client.tsx'), source, { flag: 'wx' });
  // Parse the output once before reporting a successfully created source plugin.
  manifestSchema.parse(JSON.parse(await readFile(resolve(target, 'manifest.json'), 'utf8')));
  return target;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (!args[0] || args.length > 2)
    throw new Error('Usage: pnpm plugin:scaffold <plugin-id> [display-name]');
  const directory = await scaffoldPlugin(
    process.cwd(),
    args[0],
    args[1] ??
      args[0]
        .split('-')
        .map((word) => word[0].toUpperCase() + word.slice(1))
        .join(' '),
  );
  console.log(
    [
      `Created ${directory}. Review the source before bundling it.`,
      `Add {"path":"personal-plugins/${args[0]}","version":"0.1.0","enabled":false} to the plugins in instance/composition.json.`,
      'Run pnpm registry:generate, verify and deploy the build, then enable the page in Plugins.',
    ].join('\n'),
  );
}
