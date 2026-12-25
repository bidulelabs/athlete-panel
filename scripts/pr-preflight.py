#!/usr/bin/env python3
"""Check committed and staged snapshots before publication, without editing the checkout."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True
import git_snapshot

SCANNER = Path(__file__).with_name('publication-check.py').resolve()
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
    env = None if cwd is None else {
        key: os.environ[key] for key in ('PATH', 'HOME', 'TMPDIR', 'PNPM_HOME', 'XDG_DATA_HOME',
                                         'XDG_CACHE_HOME') if key in os.environ
    }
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


def check_snapshot(label, files, paths, full):
    with tempfile.TemporaryDirectory(prefix='athlete-pr-') as directory:
        root = Path(directory)
        git_snapshot.materialize(files, root)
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
    head = head_commit()
    index = git_snapshot.entries()
    staged = changes('--cached')
    if not staged and not head:
        print('FAIL  No commit or staged files. Stage the intended files with git add.')
        return False

    print('Unstaged and untracked files are excluded.')
    ok = True
    if head:
        ok = step('HEAD publication, reachable author and committer emails',
                  [sys.executable, '-B', SCANNER, '--ref', 'HEAD'],
                  'Review python3 scripts/publication-check.py --ref HEAD locally.')
    if staged:
        print('Staged content has no commit identity. Run again after committing.')
        ok = step('staged publication', [sys.executable, '-B', SCANNER, '--staged'],
                  'Review python3 scripts/publication-check.py --staged locally and restage fixes.') and ok
    if not ok:
        return False

    paths = None
    if head:
        try:
            ref = git('rev-parse', '--verify', '--end-of-options', args.base + '^{commit}')
            base = git('merge-base', ref, head)
            paths = changes(base, head)
        except subprocess.CalledProcessError:
            print('Comparison base unavailable. Running all unit tests. Use --base REF to narrow.')
        if paths is None or paths or not staged:
            if not check_snapshot('HEAD', git_snapshot.entries(head), paths, args.full):
                return False
    if staged and not check_snapshot('Staged', index, None if paths is None else paths | staged, args.full):
        return False
    if head != head_commit() or index != git_snapshot.entries():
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
