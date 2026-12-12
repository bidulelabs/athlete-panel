import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const compilerOptions = ts.parseJsonConfigFileContent(
  ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile).config,
  ts.sys,
  root,
).options;

function reachableFiles(entry: string) {
  const reached = new Set<string>();
  const pending = [resolve(root, entry)];
  while (pending.length) {
    const file = pending.pop()!;
    if (reached.has(file)) continue;
    reached.add(file);
    if (file.includes('/node_modules/')) continue;
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      false,
    );
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      if (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
      if (clause?.isTypeOnly || (ts.isExportDeclaration(statement) && statement.isTypeOnly))
        continue;
      const resolved = ts.resolveModuleName(
        statement.moduleSpecifier.text,
        file,
        compilerOptions,
        ts.sys,
      ).resolvedModule;
      if (resolved) pending.push(resolved.resolvedFileName);
    }
  }
  return [...reached].map((file) => relative(root, file));
}

describe('race scenario outcome on the server', () => {
  it.each(['plugins/race-analysis/scenarios.ts', 'plugins/race-analysis/scenario-form.ts'])(
    '%s imports nothing from React or the UI package barrel',
    (entry) => {
      const reached = reachableFiles(entry);
      expect(reached).toContain('plugins/race-analysis/text-format.ts');
      expect(
        reached.filter((file) => /^packages\/ui\/src\/(index|primitives)\./.test(file)),
      ).toEqual([]);
      expect(reached.filter((file) => file.includes('node_modules/react/'))).toEqual([]);
    },
  );
});
