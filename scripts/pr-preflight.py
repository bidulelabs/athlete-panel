#!/usr/bin/env python3
"""Check committed and staged snapshots before publication, without editing the checkout."""
import argparse
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

SCANNER = 'scripts/publication-check.py'
READER = 'scripts/git_snapshot.py'
POLICY = 'scripts/lib/private-files.json'
# Small, explicit groups only. Anything shared or unmapped gets the whole suite.
CORE = ('contracts', 'contracts-reference', 'response-contracts', 'operation-dispatch',
        'workspace-read', 'plugins', 'registry-contributions')
GROUPS = {
    'plugins/calendar': ('calendar*', 'offline-calendar'),
    'plugins/charts': ('charts*',),
    'plugins/garmin': ('garmin*', 'activity-matching', 'ride-matching'),
    'plugins/igpsport': ('igpsport*', 'activity-streams'),
    'personal-plugins/trainer-control': ('trainer-*',),
}
GENERATED = [('registry:generate', 'registry'), ('contracts:generate', 'contracts'),
             ('skills:sync', 'skills')]


def git(*args):
    return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL).decode().rstrip('\n')


def changes(*revisions):
    names = git('diff', '--name-only', '--no-renames', '-z', *revisions, '--')
    return set(filter(None, names.split('\0')))


def selected_tests(root, paths):
    patterns = set(CORE)
    references = set()
    for path in paths:
        if path.endswith('.md') and ('/' not in path or path.startswith('docs/')):
            continue
        plugin = '/'.join(path.split('/')[:2])
        if plugin not in GROUPS or '/public/' in path or not path.endswith(('.ts', '.tsx', '.css')):
            return []
        references.add(plugin + '/')
        patterns.update(GROUPS[plugin])
    files = set()
    for pattern in patterns:
        matches = list((root / 'tests/unit').glob(pattern + '.test.ts'))
        if not matches:
            return []
        files.update(str(path.relative_to(root)) for path in matches)
    # Include consumers whose names differ from the plugin (e.g. week-hours).
    if references:
        for path in (root / 'tests/unit').rglob('*.test.ts'):
            source = path.read_text()
            if any(ref in source for ref in references):
                files.add(str(path.relative_to(root)))
    return sorted(files)


def step(title, command, remedy, cwd=None):
    start = time.monotonic()
    # Do not inherit provider, database, agent or composition overrides.
    keep = ('PATH', 'HOME', 'TMPDIR', 'PNPM_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME')
    if cwd is None:
        keep += ('GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE',
                 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_OPTIONAL_LOCKS')
    env = {key: os.environ[key] for key in keep if key in os.environ}
    result = subprocess.run(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL, capture_output=True)
    ok = result.returncode == 0
    print(f'{"PASS" if ok else "FAIL"}  {title} ({time.monotonic() - start:.1f}s)', flush=True)
    if not ok:
        # Never relay process output, paths, fixture values or Git identities.
        if cwd is None:
            for role in ('author', 'committer'):
                if f'personal-commit-{role}-email'.encode() in result.stdout:
                    print(f'  Disallowed commit {role} email. Coordinate history fixes with a maintainer.')
        print('  ' + remedy)
    return ok


def publication(directory, ref, records):
    # Bootstrap with Git itself. Importing the checkout's reader here would let
    # an unstaged edit change the scanner or policy before we checked it.
    for row in records.split('\0'):
        if not row:
            continue
        metadata, path = row.split('\t', 1)
        mode, second, third = metadata.split()
        if mode not in ('100644', '100755'):
            print('FAIL  Unsupported symlink or submodule. Review tracked modes with git ls-files --stage.')
            return False
        if not ref and third != '0':
            print('FAIL  Unmerged index. Resolve conflicts shown by git status.')
            return False
        if path in (SCANNER, READER, POLICY):
            oid = third if ref else second
            out = directory / path
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(subprocess.check_output(['git', 'cat-file', 'blob', oid],
                                                    stderr=subprocess.DEVNULL))
    # Older commits predate the batch reader. Run their own scanner unchanged.
    flags = ['--ref', 'HEAD'] if ref else ['--staged']
    title = 'HEAD publication, reachable author and committer emails' if ref else 'staged publication'
    return step(title, [sys.executable, '-I', '-B', directory / SCANNER, *flags],
                f"Review python3 scripts/publication-check.py {' '.join(flags)} locally.")


def snapshot_reader(path):
    # Use the same isolated module for the remaining checks. No import fallback
    # to the working tree, even when Python's path includes the current folder.
    spec = importlib.util.spec_from_file_location('git_snapshot', path)
    reader = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reader)
    return reader


def check_snapshot(reader, label, revision, paths, full):
    with tempfile.TemporaryDirectory(prefix='athlete-pr-') as directory:
        root = Path(directory)
        reader.materialize(reader.entries(revision), root)
        print(f'{label} snapshot', flush=True)
        if not step('offline dependencies', ['pnpm', 'install', '--offline', '--frozen-lockfile',
                                             '--ignore-scripts'],
                    'Prime the local store with pnpm install --frozen-lockfile.', root):
            return False
        if full:
            return step('full local check', ['pnpm', 'check'], 'Inspect pnpm check locally.', root)
        for script, name in GENERATED:
            if not step(name, ['pnpm', script, '--check'],
                        f'Review sources, run pnpm {script}, then review and stage the output.', root):
                return False
        if not step('import boundaries', ['pnpm', 'boundaries:check'],
                    'Run pnpm boundaries:check and fix the reported imports.', root):
            return False
        tests = selected_tests(root, paths) if paths is not None else []
        if tests:
            return step(f'{len(tests)} selected unit files', ['pnpm', 'exec', 'vitest', 'run',
                        '--fileParallelism', *tests], 'Reproduce with pnpm test:unit.', root)
        return step('all unit tests', ['pnpm', 'test:unit'], 'Reproduce with pnpm test:unit.', root)


def head_commit():
    try:
        return git('rev-parse', '--verify', 'HEAD^{commit}')
    except subprocess.CalledProcessError:
        # Before the first commit an index can still be checked.
        git('symbolic-ref', 'HEAD')
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', default='origin/main', help='Comparison ref (default origin/main)')
    parser.add_argument('--full', action='store_true', help='Run pnpm check in each snapshot')
    args = parser.parse_args()
    os.environ['GIT_OPTIONAL_LOCKS'] = '0'
    os.chdir(git('rev-parse', '--show-toplevel'))
    head = head_commit()
    index = git('ls-files', '--stage', '-z')
    staged = changes('--cached')
    if not staged and not head:
        print('FAIL  No commit or staged files. Stage the intended files with git add.')
        return False

    print('Unstaged and untracked files are excluded.')
    with tempfile.TemporaryDirectory(prefix='athlete-policy-') as directory:
        root = Path(directory)
        ok = True
        if head:
            ok = publication(root / 'head', head, git('ls-tree', '-rz', head))
        if staged:
            print('Staged content has no commit identity. Run again after committing.')
            ok = publication(root / 'staged', None, index) and ok
        if not ok:
            return False
        index_reader = snapshot_reader(root / 'staged' / READER) if staged else None
        # A first staged installation can sit on a HEAD that predates this tool.
        head_file = root / 'head' / READER
        head_reader = snapshot_reader(head_file) if head_file.is_file() else index_reader

    paths = None
    if head:
        try:
            ref = git('rev-parse', '--verify', '--end-of-options', args.base + '^{commit}')
            base = git('merge-base', ref, head)
            paths = changes(base, head)
        except subprocess.CalledProcessError:
            print('Comparison base unavailable. Running all unit tests. Use --base REF to narrow.')
        if paths is None or paths or not staged:
            if head_reader is None:
                print('FAIL  Missing snapshot reader. Check git status and restore the preflight scripts.')
                return False
            if not check_snapshot(head_reader, 'HEAD', head, paths, args.full):
                return False
    combined = None if paths is None else paths | staged
    if staged and not check_snapshot(index_reader, 'Staged', None, combined, args.full):
        return False
    if head != head_commit() or index != git('ls-files', '--stage', '-z'):
        print('FAIL  HEAD or staged content changed. Run pnpm pr:preflight again.')
        return False
    return True


if __name__ == '__main__':
    started = time.monotonic()
    try:
        passed = main()
    except (OSError, ValueError, subprocess.CalledProcessError):
        print('FAIL  Cannot check the snapshot. Check git status, regular files and pnpm install --frozen-lockfile.')
        passed = False
    print(f'Preflight {"passed" if passed else "failed"} in {time.monotonic() - started:.1f}s.')
    sys.exit(0 if passed else 1)
