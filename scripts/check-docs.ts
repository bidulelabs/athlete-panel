import { readFile, readdir, stat } from 'node:fs/promises';
import { checkLocalLinks } from './lib/docs-links';
const roots = [
  'SECURITY.md',
  'CONTRIBUTING.md',
  'THIRD_PARTY_NOTICES.md',
  'docs/changelog.md',
  'docs/release-readiness.md',
  'README.md',
  'docs/README.md',
  'docs/features.md',
  'docs/how-it-works.md',
  'docs/install.md',
  'docs/integrations.md',
  'docs/ai-agents.md',
  'docs/privacy-and-security.md',
  'docs/roadmap.md',
  'AGENTS.md',
  'PRODUCT.md',
  'DESIGN.md',
  'docs/architecture.md',
  'docs/development.md',
  'docs/demo-deployment.md',
  'docs/features',
  'docs/decisions',
  'docs/plans',
  '.agents/skills',
  '.claude/skills',
];
const files: string[] = [];
async function walk(path: string) {
  const info = await stat(path);
  if (info.isDirectory()) for (const child of await readdir(path)) await walk(`${path}/${child}`);
  else if (path.endsWith('.md')) files.push(path);
}
for (const root of roots) await walk(root);

const errors: string[] = [];
const decisionNumbers = new Map<string, string>();
for (const file of files) {
  const number = /^docs\/decisions\/(\d+)-/.exec(file)?.[1];
  if (number) {
    const previous = decisionNumbers.get(number);
    if (previous) errors.push(`Duplicate ADR ${number} in ${previous} and ${file}`);
    decisionNumbers.set(number, file);
  }
  const text = await readFile(file, 'utf8');
  if (/\{\{[A-Z_]+\}\}/.test(text)) errors.push(`${file}: unresolved template placeholder`);
  errors.push(...(await checkLocalLinks(file, text)));
  if (
    file.startsWith('docs/features/') &&
    ![
      'Purpose and scope',
      'Intended behavior',
      'Acceptance scenarios',
      'Observed implementation',
    ].every((h) => text.includes(h))
  )
    errors.push(`${file}: required feature sections missing`);
  if (
    file.startsWith('docs/decisions/') &&
    !/Status: (proposed|accepted|rejected|superseded|unconfirmed)\b/.test(text)
  )
    errors.push(`${file}: ADR status missing`);
}
if (errors.length) throw new Error(errors.join('\n'));
console.log(`Documentation content and local links checked (${files.length} files).`);
