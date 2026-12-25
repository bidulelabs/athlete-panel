import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import ts from 'typescript';
import { visitImports } from './visit-imports';

export const manifestPath = /^(?:personal-)?plugins\/[^/]+\/manifest\.json$/;
const pluginPath = /^(?:personal-)?plugins\/[^/]+/;
const script = /\.[cm]?[jt]sx?$/;
export const uiSource = (file: string) =>
  /^(?:apps\/web|packages|plugins|personal-plugins|instance)\//.test(file) &&
  !/(?:^|\/)(?:__tests__|tests|fixtures|docs)\/|\.(?:test|spec|stories)\.[cm]?[jt]sx?$/.test(file);

// Read only source blobs. The checkout can be a merge commit or contain uncommitted changes.
// Do not extract trees, follow symlinks or execute either revision's code.
function sources(commit: string, cwd?: string) {
  const git = (args: string[], input?: string) =>
    execFileSync('git', args, { cwd, input, maxBuffer: 32 * 1024 * 1024 });
  const entries = git(['ls-tree', '-r', '-z', commit, '--'])
    .toString()
    .split('\0')
    .flatMap((line) => {
      const [meta, ...name] = line.split('\t');
      const file = name.join('\t');
      if (
        !meta.startsWith('100') ||
        (file !== 'tsconfig.json' &&
          !(uiSource(file) && (script.test(file) || file.endsWith('.json'))))
      )
        return [];
      return [{ file, id: meta.split(' ')[2] }];
    });
  const bytes = git(['cat-file', '--batch'], entries.map(({ id }) => id + '\n').join(''));
  let offset = 0;
  const files = new Map<string, string>();
  for (const { file, id } of entries) {
    const end = bytes.indexOf(10, offset);
    const [oid, type, size] = bytes.toString('utf8', offset, end).split(' ');
    if (oid !== id || type !== 'blob') throw new Error('Cannot read ' + file);
    offset = end + 1;
    files.set(file, bytes.toString('utf8', offset, offset + Number(size)));
    offset += Number(size) + 1;
  }
  return files;
}

// Limit pure re-export indexes to directly named implementations. Keep all edges for
// namespaces, side effects, nested barrels and imports the checker cannot resolve.
function namedBindings(program: ts.Program, path: string, node?: ts.Node) {
  if (
    !node ||
    !ts.isImportDeclaration(node.parent) ||
    !/^\/packages\/[^/]+\/src\/index\.ts$/.test(path)
  )
    return;
  const clause = node.parent.importClause;
  const bindings = clause?.namedBindings;
  const barrel = program.getSourceFile(path);
  if (
    clause?.name ||
    !bindings ||
    !ts.isNamedImports(bindings) ||
    !barrel?.statements.every(ts.isExportDeclaration)
  )
    return;
  return { bindings, barrel };
}
function namedSources(program: ts.Program, path: string, node?: ts.Node) {
  const match = namedBindings(program, path, node);
  if (!match) return;
  const { bindings, barrel } = match;
  const checker = program.getTypeChecker();
  const sources = new Set<string>();
  for (const element of bindings.elements) {
    if (element.isTypeOnly) continue;
    const symbol = checker.getSymbolAtLocation(element.name);
    if (!symbol || !(symbol.flags & ts.SymbolFlags.Alias)) return;
    const source = checker.getAliasedSymbol(symbol).valueDeclaration?.getSourceFile();
    if (
      !source ||
      !barrel.statements.some(
        (statement) =>
          ts.isExportDeclaration(statement) &&
          statement.moduleSpecifier &&
          checker.getSymbolAtLocation(statement.moduleSpecifier)?.declarations?.includes(source),
      )
    )
      return;
    sources.add(source.fileName.slice(1));
  }
  if (sources.size) return [...sources];
}

type Edge = { target: string; leaf?: boolean };
function runtimeImports(files: Map<string, string>) {
  const config = ts.parseConfigFileTextToJson('tsconfig.json', files.get('tsconfig.json') ?? '{}');
  if (config.error) throw new Error('Cannot read tsconfig.json for visual review.');
  const { options } = ts.convertCompilerOptionsFromJson(config.config.compilerOptions ?? {}, '/');
  const host: ts.CompilerHost = {
    getSourceFile(path, version) {
      const text = files.get(path.slice(1));
      return text === undefined ? undefined : ts.createSourceFile(path, text, version, true);
    },
    getDefaultLibFileName: () => 'lib.d.ts',
    writeFile: () => {
      throw new Error('Read-only source graph');
    },
    getCanonicalFileName: (path) => path,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    getCurrentDirectory: () => '/',
    fileExists: (path) => files.has(path.slice(1)),
    readFile: (path) => files.get(path.slice(1)),
  };
  const program = ts.createProgram(
    [...files.keys()].filter((file) => script.test(file)).map((file) => '/' + file),
    { ...options, allowJs: true, noLib: true, types: [], noEmit: true },
    host,
  );
  const clients: string[] = [];
  const imports = new Map<string, Edge[]>();
  for (const source of program.getSourceFiles()) {
    const file = source.fileName.slice(1);
    if (!script.test(file) || source.isDeclarationFile) continue;
    if (
      source.statements.some(
        (s) =>
          ts.isExpressionStatement(s) &&
          ts.isStringLiteral(s.expression) &&
          s.expression.text === 'use client',
      )
    ) {
      clients.push(file);
    }
    const targets: Edge[] = [];
    visitImports(source, (specifier, typeOnly, node) => {
      if (typeOnly) return;
      const resolved = ts.resolveModuleName(specifier, '/' + file, options, host).resolvedModule;
      if (!resolved) {
        if (specifier.startsWith('.'))
          targets.push({ target: posix.join(posix.dirname(file), specifier) });
        return;
      }
      const target = resolved.resolvedFileName.slice(1);
      const named = namedSources(program, resolved.resolvedFileName, node);
      if (named) {
        targets.push({ target, leaf: true }, ...named.map((target) => ({ target })));
      } else targets.push({ target });
    });
    imports.set(file, targets);
  }
  return { imports, clients, program };
}

type Manifest = {
  routes?: { path: string }[];
  slots?: { id: string; kind: string }[];
  client?: string;
  public?: { client?: string; shared?: string };
  workoutValidator?: string;
};
const slotHosts: Record<string, string[]> = {
  'plugin-settings': ['/plugins'],
  'workout-actions': ['/calendar', '/plans'],
  'workout-badge': ['/calendar'],
  inspector: ['/calendar', '/plans'],
  'activity-detail': ['/activities'],
  onboarding: ['/settings'],
};

const hostsFor = (kind: string) => slotHosts[kind] ?? ['/calendar'];

// A single client entry can register unrelated controls on several host pages.
// Trace the registered value, not every import used by the plugin's main page.
function slotTarget(checker: ts.TypeChecker, source: ts.SourceFile | undefined, id: string) {
  if (!source) return;
  const module = checker.getSymbolAtLocation(source);
  const registry =
    module && checker.getExportsOfModule(module).find((s) => s.name === 'contributions');
  const property =
    registry &&
    checker.getTypeOfSymbolAtLocation(registry, source).getProperty(id)?.valueDeclaration;
  if (!property) return;
  if (ts.isShorthandPropertyAssignment(property))
    return checker.getShorthandAssignmentValueSymbol(property);
  if (ts.isPropertyAssignment(property)) return checker.getSymbolAtLocation(property.initializer);
}

function valueOf(checker: ts.TypeChecker, symbol?: ts.Symbol) {
  if (!symbol) return;
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

function slotImplementation(checker: ts.TypeChecker, symbol: ts.Symbol | undefined, dir: string) {
  const target = valueOf(checker, symbol);
  const root = target?.valueDeclaration;
  if (!root || !root.getSourceFile().fileName.startsWith('/' + dir + '/')) return;
  const files = new Set<string>();
  const seen = new Set<ts.Node>();
  const visit = (node: ts.Node) => {
    if (seen.has(node) || ts.isTypeNode(node)) return;
    seen.add(node);
    if (ts.isIdentifier(node)) {
      const value = valueOf(checker, checker.getSymbolAtLocation(node))?.valueDeclaration;
      if (value && value.getSourceFile().fileName.startsWith('/' + dir + '/')) {
        files.add(value.getSourceFile().fileName.slice(1));
        visit(value);
      }
    }
    ts.forEachChild(node, visit);
  };
  files.add(root.getSourceFile().fileName.slice(1));
  visit(root);
  return { files, binding: root.getSourceFile().fileName + '#' + target.name };
}

function slotIndex(
  { program, imports }: ReturnType<typeof runtimeImports>,
  manifests: Map<string, Manifest>,
) {
  const checker = program.getTypeChecker();
  const slots = new Map<
    string,
    { hosts: string[]; implementation: ReturnType<typeof slotImplementation> }
  >();
  for (const [dir, manifest] of manifests) {
    const client = posix.join(dir, manifest.client ?? '');
    const source = program.getSourceFile('/' + client);
    for (const { id, kind } of manifest.slots ?? []) {
      const target = slotTarget(checker, source, id);
      const implementation = slotImplementation(checker, target, dir);
      // Styles and other side-effect assets have no identifier in a JSX expression.
      if (implementation) {
        for (const file of implementation.files)
          for (const edge of imports.get(file) ?? [])
            if (!script.test(edge.target)) implementation.files.add(edge.target);
      }
      slots.set(dir + '/' + id, { hosts: hostsFor(kind), implementation });
    }
  }
  return slots;
}

function screenRoots(files: Map<string, string>) {
  const pages = new Set(['/plugins']);
  const owners = new Map<string, string[]>();
  const manifests = new Map<string, Manifest>();
  const primary = new Map<string, string[]>();
  const roots: [string, string[]][] = [];
  for (const [file, text] of files) {
    if (manifestPath.test(file)) {
      const manifest: Manifest = JSON.parse(text);
      const dir = posix.dirname(file);
      manifests.set(dir, manifest);
      const routes = (manifest.routes ?? []).map(({ path }) => path);
      for (const route of routes) pages.add(route);
      if (routes.length) primary.set(dir, [...routes]);
      // A client can also contribute controls to another page, even without a route of its own.
      for (const { kind } of manifest.slots ?? []) routes.push(...hostsFor(kind));
      owners.set(dir, routes);
      for (const entry of [
        manifest.client,
        manifest.public?.client,
        manifest.public?.shared,
        manifest.workoutValidator,
      ])
        if (entry) roots.push([posix.join(dir, entry), routes]);
    }
    const page = file.match(/^apps\/web\/app\/([a-z0-9/-]+)\/page\.[jt]sx?$/);
    if (page) {
      pages.add('/' + page[1]);
      owners.set(posix.dirname(file), ['/' + page[1]]);
    }
  }
  return { pages, owners, roots, primary, manifests };
}

export function screenIndex(files: Map<string, string>) {
  const { pages, owners, roots, primary, manifests } = screenRoots(files);
  const browser = new Map<string, Set<string>>();
  const workspace = [...pages].filter((p) => p !== '/login');
  const owner = (file: string) => {
    for (let dir = posix.dirname(file); dir !== '.'; dir = posix.dirname(dir)) {
      const routes = owners.get(dir);
      if (routes) return routes;
    }
    return [];
  };
  const graph = runtimeImports(files);
  const { imports, clients } = graph;
  const slots = slotIndex(graph, manifests);
  for (const file of clients) roots.push([file, owner(file)]);
  for (const [root, routes] of roots) {
    const seen = new Set<string>();
    const visit = (file: string, leaf = false) => {
      if (seen.has(file)) return;
      const screens = browser.get(file) ?? new Set<string>();
      for (const path of routes) screens.add(path);
      browser.set(file, screens);
      if (leaf) return;
      seen.add(file);
      for (const { target, leaf } of imports.get(file) ?? []) visit(target, leaf);
    };
    visit(root);
  }
  // A re-export can still have side effects. Keep the full runtime graph for detection,
  // even where named imports narrow the screen list for a module.
  for (const file of browser.keys())
    for (const { target } of imports.get(file) ?? [])
      if (!browser.has(target)) browser.set(target, new Set());
  function screens(file: string) {
    if (file === 'apps/web/app/globals.css' || file === 'apps/web/app/layout.tsx') return pages;
    const routes = new Set([...owner(file), ...(browser.get(file) ?? [])]);
    if (routes.size || pluginPath.test(file))
      return new Set([...routes].filter((route) => pages.has(route)));
    // Unscoped workspace controls and assets are shared by all workspace pages.
    return new Set(workspace);
  }
  function direct(file: string, other = slots) {
    const plugin = file.match(pluginPath)?.[0];
    if (!plugin || !primary.has(plugin)) return owner(file);
    const routes = new Set(primary.get(plugin));
    for (const [key, { hosts, implementation }] of slots) {
      if (!key.startsWith(plugin + '/')) continue;
      // Keep the host when a registration cannot be resolved, or a client or
      // re-export switches the control without changing its implementation.
      if (
        !implementation ||
        implementation.files.has(file) ||
        implementation.binding !== other.get(key)?.implementation?.binding
      )
        for (const host of hosts) routes.add(host);
    }
    return routes;
  }
  return { pages, browser, screens, direct, slots };
}

export type ScreenIndex = ReturnType<typeof screenIndex>;
export function committedScreens(base: string, head: string, cwd?: string) {
  const ancestor = execFileSync('git', ['merge-base', '--', base, head], {
    cwd,
    encoding: 'utf8',
  }).trim();
  return { before: screenIndex(sources(ancestor, cwd)), after: screenIndex(sources(head, cwd)) };
}
