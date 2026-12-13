import { readFile, stat } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';

// Links and heading-like shell comments inside fenced examples aren't page navigation.
function outsideCodeFences(markdown: string) {
  let fence = '';
  const lines: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = '';
    } else if (marker) {
      fence = marker[1];
    } else {
      lines.push(line);
    }
  }
  return lines.join('\n');
}

function* references(markdown: string) {
  for (const match of markdown.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) yield match[1];
  const html = markdown.replace(/<!--[\s\S]*?-->|`+[^`\n]*`+/g, '');
  for (const [tag] of html.matchAll(/<[a-z][\w-]*\s+(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
    for (const [, attribute, quoted, single, bare] of tag.matchAll(
      /\s([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/g,
    )) {
      const name = attribute.toLowerCase();
      if (!['href', 'src', 'srcset'].includes(name)) continue;
      const value = (quoted ?? single ?? bare).trim();
      if (name === 'srcset') {
        for (const candidate of value.split(',')) {
          const url = candidate.trim().split(/\s+/)[0];
          if (url) yield url;
        }
      } else yield value;
    }
  }
}

export async function checkLocalLinks(file: string, text: string) {
  const errors: string[] = [];
  const markdown = outsideCodeFences(text);
  for (const reference of references(markdown)) {
    const [path, anchor] = reference.split('#');
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) continue;
    const link = path.split('?')[0];
    const target = link ? resolve(dirname(file), link) : resolve(file);
    if (!(await stat(target).catch(() => null))) errors.push(`${file}: missing link ${link}`);
    else if (anchor && target.endsWith('.md')) {
      const body = link ? outsideCodeFences(await readFile(target, 'utf8')) : markdown;
      const headings = [...body.matchAll(/^#{1,6}\s+(.+)$/gm)].map((h) =>
        h[1]
          .toLowerCase()
          .replace(/[^\p{L}\p{N}_ -]/gu, '')
          .trim()
          .replace(/ /g, '-'),
      );
      if (!headings.includes(decodeURIComponent(anchor)))
        errors.push(`${file}: missing anchor ${link}#${anchor}`);
    }
  }
  return errors;
}
