import hashlib
import importlib.util
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

SCANNER = Path(__file__).resolve().parents[2] / 'scripts/publication-check.py'
spec = importlib.util.spec_from_file_location('publication', SCANNER)
scanner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scanner)


class PublicationChecks(unittest.TestCase):
    def test_shared_recursive_packaging_policy(self):
        root = SCANNER.parent.parent
        fixtures = json.loads((root / 'tests/fixtures/packaging.json').read_text())
        for name in fixtures['excluded']:
            self.assertIn((0, 'private-or-generated-file'), list(scanner.findings(name, b'synthetic fixture')), name)
        for name in fixtures['included'] + fixtures['required']:
            self.assertEqual(list(scanner.findings(name, b'synthetic source')), [], name)
        patterns = (root / '.dockerignore').read_text().splitlines()
        for name in scanner.PRIVATE_FILES['names']:
            self.assertIn('**/' + name, patterns)
        for path_prefix in scanner.PRIVATE_FILES.get('paths', []):
            self.assertIn('**/' + path_prefix, patterns)
        for suffix in scanner.PRIVATE_FILES['suffixes']:
            self.assertIn('**/*' + suffix, patterns)
        for suffix in scanner.PRIVATE_FILES['caseInsensitiveSuffixes']:
            self.assertIn('**/*.' + ''.join(f'[{c}{c.upper()}]' for c in suffix[1:]), patterns)
        self.assertIn('**/.env*', patterns)
        self.assertIn('!**/.env.example', patterns)
        self.assertLess(patterns.index('!**/.env.example'), patterns.index('**/.secrets'))

    def test_git_ignores_only_private_packaging_probes_on_case_sensitive_hosts(self):
        root = SCANNER.parent.parent
        fixtures = json.loads((root / 'tests/fixtures/packaging.json').read_text())
        with tempfile.TemporaryDirectory() as directory:
            subprocess.run(['git', 'init', '-q'], cwd=directory, check=True)
            (Path(directory) / '.gitignore').write_bytes((root / '.gitignore').read_bytes())
            paths = fixtures['excluded'] + fixtures['included'] + fixtures['required']
            ignored = subprocess.run(
                ['git', '-c', 'core.ignoreCase=false', '-c', 'core.excludesFile=/dev/null',
                 'check-ignore', '--no-index', '--stdin'],
                cwd=directory, input='\n'.join(paths) + '\n', capture_output=True, text=True, check=True)
            self.assertCountEqual(ignored.stdout.splitlines(), fixtures['excluded'])

    def test_private_files_and_sensitive_patterns_without_values(self):
        self.assertIn((0, 'private-or-generated-file'), list(scanner.findings('private-exports/context.json', b'{}')))
        self.assertIn((0, 'private-or-generated-file'), list(scanner.findings('docs/run.history-review.json', b'{}')))
        self.assertIn((0, 'private-or-generated-file'), list(scanner.findings('.impeccable/critique/review.md', b'notes')))
        self.assertIn((0, 'private-or-generated-file'), list(scanner.findings('exports/activity.fit', b'fit')))
        self.assertIn((0, 'private-or-generated-file'), list(scanner.findings('apple_health_export/export.xml', b'<xml/>')))
        self.assertIn((0, 'private-or-generated-file'), list(scanner.findings('.garth/oauth1_token.json', b'{}')))
        self.assertEqual(list(scanner.findings('.impeccable/design.json', b'{"schemaVersion":2}')), [])
        self.assertEqual(list(scanner.findings('.env.example', b'ENCRYPTION_KEY=')), [])
        self.assertEqual(list(scanner.findings('packages/host/migrations/001.sql', b'create table test();')), [])
        secret = ('ghp_' + 'A' * 36).encode()
        self.assertEqual(list(scanner.findings('example.txt', secret)), [(1, 'github-token')])

    def test_personal_home_paths_unix_root_and_windows(self):
        unix_user = ('/' + 'Users/alice/projects/app').encode()
        unix_home = ('HOME=/' + 'home/bob').encode()
        unix_root = ('(A: /' + 'root/design_review_a)').encode()
        file_uri = ('file:///' + 'Users/alice/notes.md').encode()
        win_single = ('C:\\' + 'Users\\alice\\export.fit').encode()
        win_escaped = ('"C:\\\\' + 'Users\\\\alice\\\\export.fit"').encode()
        win_forward = ('D:/' + 'Users/bob/docs').encode()

        for payload in (unix_user, unix_home, unix_root, file_uri, win_single, win_escaped, win_forward):
            self.assertEqual(list(scanner.findings('note.txt', payload)), [(1, 'personal-home-path')], payload)

        harmless = (
            'See https://example.com/home/overview and https://example.com/root/docs\n'
            'Relative docs/root/guide.md or trailing /root/ and /Users/ labels.\n'
        ).encode()
        self.assertEqual(list(scanner.findings('doc.md', harmless)), [])

    def test_modern_token_prefixes_and_jwt_detection(self):
        cases = [
            ('sk-' + 'ant-' + 'api03-' + 'A' * 24, 'anthropic-token'),
            ('sk-' + 'proj-' + 'A' * 24, 'openai-token'),
            ('sk-' + 'A' * 24, 'openai-token'),
            ('vercel_' + 'A' * 24, 'vercel-token'),
            ('vcp_' + 'A' * 24, 'vercel-token'),
            ('xox' + 'b-1234567890-abcdef1234', 'slack-token'),
            ('xox' + 'p-1234567890-abcdef1234', 'slack-token'),
            ('AI' + 'za' + 'A' * 35, 'google-api-key'),
            ('AS' + 'IA' + 'A' * 16, 'aws-access-key'),
            ('.'.join(['ey' + 'JhbGciOiJIUzI1NiJ9', 'ey' + 'JzdWIiOiIxMjM0NTY3ODkwIn0', 'A' * 24]), 'jwt'),
        ]
        for token, expected_rule in cases:
            self.assertEqual(list(scanner.findings('example.txt', token.encode())), [(1, expected_rule)], expected_rule)

    def test_index_scan_reads_staged_bytes_not_the_fixed_working_copy(self):
        with tempfile.TemporaryDirectory(prefix='athlete-panel-publication-test-') as folder:
            root = Path(folder)
            subprocess.run(['git', 'init', '-q', folder], check=True)
            secret = 'ghp_' + 'B' * 36
            (root / 'note.txt').write_text(secret)
            subprocess.run(['git', 'add', 'note.txt'], cwd=root, check=True)
            (root / 'note.txt').write_text('Corrected working copy')
            result = subprocess.run(['python3', str(SCANNER), '--staged'], cwd=root, text=True, capture_output=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn('github-token', result.stdout)
            self.assertNotIn(secret, result.stdout + result.stderr)
            candidate = subprocess.run(['python3', str(SCANNER), '--worktree'], cwd=root, text=True, capture_output=True)
            self.assertEqual(candidate.returncode, 0)
            alias = subprocess.run(['python3', str(SCANNER), '--working-tree'], cwd=root, text=True, capture_output=True)
            self.assertEqual(alias.returncode, 0)
            (root / 'note.txt').unlink()
            deleted_ok = subprocess.run(['python3', str(SCANNER), '--working-tree'], cwd=root, text=True, capture_output=True)
            self.assertEqual(deleted_ok.returncode, 0)

    def test_unreadable_blob_fails_cleanly_even_from_subdirectory(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
            nested = root / 'nested'
            nested.mkdir()
            private = 'sensitive-fixture-name'
            subprocess.run(['git', 'update-index', '--add', '--info-only', '--cacheinfo',
                            '100644', 'a' * 40, private], cwd=root, check=True)
            result = subprocess.run(['python3', SCANNER, '--staged'], cwd=nested,
                                    capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            output = result.stdout + result.stderr
            self.assertIn('unreadable-file', output)
            self.assertNotIn('Traceback', output)
            self.assertNotIn(private, output)

    def test_batch_reads_exact_binary_blobs_and_unusual_paths_in_both_snapshots(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
            data = {'empty': b'', 'line\nname': b'\0binary\xff\n', 'tab\tname': b'no newline'}
            for name, body in data.items():
                (root / name).write_bytes(body)
            subprocess.run(['git', 'add', '.'], cwd=root, check=True)
            subprocess.run(['git', '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
                            'commit', '-qm', 'test', '--no-gpg-sign'], cwd=root, check=True)
            (root / 'empty').write_text('unstaged')
            report = root / '.runtime' / 'inventory.json'
            for args in (['--ref', 'HEAD'], ['--staged']):
                subprocess.run(['python3', SCANNER, *args, '--inventory', report],
                               cwd=root, check=True, capture_output=True)
                files = json.loads(report.read_text())['files']
                self.assertEqual({row['path']: row['sha256'] for row in files},
                                 {name: hashlib.sha256(body).hexdigest() for name, body in data.items()})

    def test_ref_scan_checks_commit_emails_and_withholds_values(self):
        for allowed in (
            '12345+dev@users.noreply.github.com',
            'noreply@github.com',
            'dev@users.noreply.gitlab.com',
            'dev@example.com',
            'dev@sub.example.org',
            'dev@athlete.example',
            'dev@localhost',
            'dev@runner.localhost',
        ):
            self.assertTrue(scanner.is_allowed_commit_email(allowed), allowed)
        for disallowed in (
            'alice@gmail.com',
            'bob@company.org',
            'alice@github.com',
            'alice@myexample.com',
            '',
            'not-an-email',
        ):
            self.assertFalse(scanner.is_allowed_commit_email(disallowed), disallowed)

        with tempfile.TemporaryDirectory(prefix='athlete-panel-commit-email-test-') as folder:
            root = Path(folder)
            subprocess.run(['git', 'init', '-q', folder], check=True)

            def commit_file(filename, content, author_email, committer_email):
                (root / filename).write_text(content)
                subprocess.run(['git', 'add', filename], cwd=root, check=True)
                env = {
                    **os.environ,
                    'GIT_CONFIG_NOSYSTEM': '1',
                    'GIT_CONFIG_GLOBAL': os.devnull,
                    'GIT_AUTHOR_NAME': 'Test Author',
                    'GIT_AUTHOR_EMAIL': author_email,
                    'GIT_COMMITTER_NAME': 'Test Committer',
                    'GIT_COMMITTER_EMAIL': committer_email,
                }
                subprocess.run(
                    ['git', 'commit', '-q', '--no-gpg-sign', '-m', f'add {filename}'],
                    cwd=root,
                    env=env,
                    check=True,
                )

            commit_file('clean.txt', 'hello\n', '123+dev@users.noreply.github.com', 'noreply@github.com')
            clean = subprocess.run(['python3', str(SCANNER), '--ref', 'HEAD'], cwd=root, text=True, capture_output=True)
            self.assertEqual(clean.returncode, 0, clean.stdout + clean.stderr)

            personal_author = 'alice.private@gmail.com'
            commit_file('second.txt', 'hello\n', personal_author, 'noreply@github.com')
            bad_author = subprocess.run(['python3', str(SCANNER), '--ref', 'HEAD'], cwd=root, text=True, capture_output=True)
            self.assertEqual(bad_author.returncode, 1)
            self.assertIn('personal-commit-author-email', bad_author.stdout)
            self.assertNotIn(personal_author, bad_author.stdout + bad_author.stderr)

            personal_committer = 'bob.private@proton.me'
            commit_file('third.txt', 'hello\n', '123+dev@users.noreply.github.com', personal_committer)
            bad_committer = subprocess.run(['python3', str(SCANNER), '--ref', 'HEAD'], cwd=root, text=True, capture_output=True)
            self.assertEqual(bad_committer.returncode, 1)
            self.assertIn('personal-commit-committer-email', bad_committer.stdout)
            self.assertNotIn(personal_committer, bad_committer.stdout + bad_committer.stderr)


if __name__ == '__main__':
    unittest.main()
