import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const root = new URL('../', import.meta.url);
const source = (path) => readFile(new URL(path, root), 'utf8');
const publicDir = new URL('apps/web/public/', root);
const result = await build({
  absWorkingDir: fileURLToPath(root),
  entryPoints: ['apps/web/pwa/offline.tsx'],
  outdir: 'offline',
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const themeModule = await transform(await source('packages/ui/src/theme.ts'), {
  loader: 'ts',
  format: 'esm',
});
const { applySavedThemeScript } = await import(
  `data:text/javascript;base64,${Buffer.from(themeModule.code).toString('base64')}`
);
const globalPath = 'apps/web/app/globals.css';
const globalStyles = await postcss([
  tailwind({ base: fileURLToPath(new URL('apps/web/', root)), optimize: true }),
]).process(await source(globalPath), { from: fileURLToPath(new URL(globalPath, root)) });
const css = globalStyles.css + result.outputFiles.find((file) => file.path.endsWith('.css')).text;
const script = result.outputFiles
  .find((file) => file.path.endsWith('.js'))
  .text.replace(/<\/script/gi, '<\\/script');
const html = `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Training calendar · Athlete Panel</title><script>${applySavedThemeScript}</script><style>${css}</style></head><body><div id="root"></div><script>${script}</script></body></html>`;
const digest = createHash('sha256').update(html).digest('hex');
const pdfWorker = await readFile(
  new URL('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', root),
);
const pdfDigest = createHash('sha256').update(pdfWorker).digest('hex');
const worker = (await source('apps/web/pwa/service-worker.js'))
  .replace('OFFLINE_READER_SHA256', digest)
  .replace('PDF_WORKER_SHA256', pdfDigest);
await mkdir(publicDir, { recursive: true });
await writeFile(new URL('offline-calendar.html', publicDir), html);
await writeFile(new URL('workout-pdf-worker.mjs', publicDir), pdfWorker);
await writeFile(new URL('sw.js', publicDir), worker);
