"""Exercise the CLI against real Git history and index bytes, with no network or database."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

PREFLIGHT = Path(__file__).resolve().parents[2] / 'scripts/pr-preflight.py'
ALLOWED = 'fixture@example.invalid'
PRIVATE = 'synthetic-personal@private.invalid-domain'
SECRET = 'ghp_' + 'Q' * 36


class Preflight(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
        self.root = home / 'repo'
        self.root.mkdir()
        self.calls = home / 'calls'
        self.env = dict(PATH=str(home) + os.pathsep + os.environ['PATH'], HOME=str(home),
                        DATABASE_URL=SECRET, TEST_DATABASE_URL=SECRET, GH_TOKEN=SECRET,
                        ATHLETE_PANEL_INSTANCE_PATH=SECRET)
        self.git('init', '-q')
        # Run the real scanner. Record pnpm calls and test which snapshot the
        # generators, boundary checker and unit tests actually see.
        pnpm = home / 'pnpm'
        pnpm.write_text(f"""#!/usr/bin/env python3
from pathlib import Path
import os, sys
assert not any(k in os.environ for k in ('DATABASE_URL', 'TEST_DATABASE_URL', 'GH_TOKEN', 'ATHLETE_PANEL_INSTANCE_PATH'))
args = ' '.join(sys.argv[1:])
with open({str(self.calls)!r}, 'a') as calls:
    print(args, file=calls)
print({SECRET!r}, file=sys.stderr)
Path('cache').write_text('only in the disposable snapshot')
if Path('plugins/charts/view.ts').read_text() == sys.argv[1]:
    print({PRIVATE!r})
    sys.exit(1)
""")
        pnpm.chmod(0o755)
        for test in ('contracts', 'contracts-reference', 'response-contracts', 'operation-dispatch',
                     'workspace-read', 'plugins', 'registry-contributions', 'charts', 'charts-volume'):
            self.stage(f'tests/unit/{test}.test.ts')
        self.stage('tests/unit/edited-weeks.test.ts', 'import "../../plugins/charts/view"')
        self.stage('plugins/charts/view.ts', 'initial')

    def git(self, *args, **env):
        return subprocess.check_output(['git', *args], cwd=self.root, env={**self.env, **env})

    def stage(self, name, value='clean'):
        path = self.root / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(value)
        self.git('add', '--', name)
        return path

    def commit(self, author=ALLOWED, committer=ALLOWED):
        self.git('commit', '-qm', 'fixture', GIT_AUTHOR_NAME='Fixture', GIT_AUTHOR_EMAIL=author,
                 GIT_COMMITTER_NAME='Fixture', GIT_COMMITTER_EMAIL=committer)

    def start(self):
        self.commit()
        self.git('update-ref', 'refs/remotes/origin/main', 'HEAD')

    def snapshot(self):
        return {p.relative_to(self.root): p.read_bytes() for p in self.root.rglob('*') if p.is_file()}

    def check_cli(self, *args, failure=None):
        self.calls.write_text('')
        before = self.snapshot()
        result = subprocess.run([sys.executable, '-B', PREFLIGHT, *args], cwd=self.root,
                                env=self.env, text=True, capture_output=True)
        self.assertEqual(self.snapshot(), before)
        output = result.stdout + result.stderr
        self.assertNotIn(SECRET, output)
        self.assertNotIn(PRIVATE, output)
        self.assertEqual(result.returncode, 1 if failure else 0, output)
        if failure:
            self.assertIn(failure, output)
        self.assertRegex(output, r'Preflight (passed|failed) in \d+\.\ds')
        return output, self.calls.read_text()

    def test_initial_staged_and_committed_modes(self):
        output, calls = self.check_cli()
        self.assertIn('staged publication', output)
        self.assertNotIn('HEAD publication', output)
        self.assertIn('test:unit', calls)
        self.start()
        self.stage('plugins/charts/view.ts', 'changed')
        output, calls = self.check_cli()
        self.assertIn('Staged content has no commit identity', output)
        self.assertNotIn('HEAD snapshot', output)
        self.assertIn('registry:generate --check', calls)
        self.assertIn('contracts:generate --check', calls)
        self.assertIn('skills:sync --check', calls)
        self.assertIn('boundaries:check', calls)
        for test in ['charts', 'charts-volume', 'contracts', 'operation-dispatch', 'edited-weeks']:
            self.assertIn(f'tests/unit/{test}.test.ts', calls)
        self.commit()
        output, _ = self.check_cli()
        self.assertIn('HEAD snapshot', output)
        self.assertNotIn('staged publication', output)

    def test_unknown_base_shared_contract_unknown_file_and_full_mode(self):
        self.start()
        self.assertIn('selected unit files', self.check_cli()[0])
        output, calls = self.check_cli('--base', 'missing')
        self.assertIn('base unavailable', output)
        self.assertIn('test:unit', calls)
        self.stage('packages/contracts/src/index.ts')
        self.assertIn('test:unit', self.check_cli()[1])
        self.git('rm', '-q', '-f', 'packages/contracts/src/index.ts')
        self.stage('unmapped.txt')
        self.assertIn('test:unit', self.check_cli()[1])
        self.assertIn('\ncheck\n', self.check_cli('--full')[1])

    def test_mixed_checks_both_snapshots_even_when_one_masks_the_other(self):
        self.start()
        self.stage('plugins/charts/view.ts', 'revision')
        self.commit()
        self.stage('plugins/charts/view.ts', 'staged')
        output, calls = self.check_cli()
        self.assertIn('HEAD snapshot', output)
        self.assertIn('Staged snapshot', output)
        self.assertEqual(calls.count('registry:generate --check'), 2)
        self.stage('plugins/charts/view.ts', 'skills:sync')
        self.commit()
        self.stage('plugins/charts/view.ts', 'staged fix')
        self.check_cli(failure='FAIL  skills')

    def test_rejects_bad_author_or_committer_in_history_even_with_staged_work(self):
        self.commit(author=PRIVATE)
        self.stage('docs/readme.md')
        self.check_cli(failure='Disallowed commit author email')
        self.commit(committer=PRIVATE)
        self.stage('another.md')
        self.check_cli(failure='Disallowed commit committer email')

    def test_rejects_sensitive_staged_or_committed_content_despite_working_fix(self):
        self.start()
        self.stage('private-name-' + SECRET, SECRET).write_text('corrected')
        self.assertEqual(self.check_cli(failure='FAIL  staged publication')[1], '')
        self.commit()
        self.assertEqual(self.check_cli(failure='FAIL  HEAD publication')[1], '')

    def test_generated_boundary_and_unit_failures_cannot_be_masked_by_unstaged_fixes(self):
        self.start()
        for marker, message in [('registry:generate', 'FAIL  registry'),
                                ('contracts:generate', 'FAIL  contracts'),
                                ('skills:sync', 'FAIL  skills'),
                                ('boundaries:check', 'FAIL  import boundaries'),
                                ('exec', 'selected unit files')]:
            with self.subTest(marker=marker):
                self.stage('plugins/charts/view.ts', marker).write_text('unstaged fix')
                self.check_cli(failure=message)
