import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkLocalLinks } from '../../scripts/lib/docs-links';

it('checks local links and both themes, including alternate srcset candidates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-links-'));
  const file = join(root, 'README.md');
  try {
    for (const image of ['light.svg', 'dark.svg', 'dark-2x.svg'])
      await writeFile(join(root, image), '<svg/>');
    await writeFile(join(root, 'guide.md'), '## Local install');
    const text = `<a href="guide.md#local-install"><picture>
      <source media="(prefers-color-scheme: dark)"
        srcset='dark.svg 1x, dark-2x.svg 2x'>
      <img src="light.svg?v=2">
    </picture></a>
    <a href=guide.md#local-install><img alt="Example src=ignored.svg" src=light.svg></a>
    <img src="https://example.com/badge"><a href="//example.com/demo">Demo</a>
~~~html
<img src="example.png">
~~~`;
    expect(await checkLocalLinks(file, text)).toEqual([]);
    expect(await checkLocalLinks(file, '<img src=broken.png><source srcset=missing.svg>')).toEqual([
      `${file}: missing link broken.png`,
      `${file}: missing link missing.svg`,
    ]);
    const missing = text
      .replace('dark-2x.svg', 'absent.svg')
      .replace('light.svg', 'gone.svg')
      .replace('#local-install', '#missing');
    expect(await checkLocalLinks(file, missing)).toEqual([
      `${file}: missing anchor guide.md#missing`,
      `${file}: missing link absent.svg`,
      `${file}: missing link gone.svg`,
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
