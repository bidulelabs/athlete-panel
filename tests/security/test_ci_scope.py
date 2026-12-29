"""PR verification stays full while the proposed scopes are observed."""
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts import ci_scope


PROSE = b'docs/plans/ci-cleanup-execution.md'
RECAP = b'plugins/charts/year-recap.css'


def edit(path, modes=b'100644 100644', status=b'M'):
    return b':' + modes + b' ' + b'a' * 40 + b' ' + b'b' * 40 + b' ' + status + b'\0' + path + b'\0'


def payload(base='a' * 40, head='b' * 40):
    return {'action': 'opened', 'pull_request': {
        'base': {'sha': base, 'ref': 'main', 'repo': {'full_name': 'a/b'}},
        'head': {'sha': head, 'repo': {'full_name': 'a/b'}},
        'labels': [], 'changed_files': 1,
    }}


class ScopeTest(unittest.TestCase):
    def test_only_regular_edits_in_a_single_group(self):
        self.assertEqual(ci_scope.classify(edit(PROSE) + edit(b'docs/roadmap.md'), 2)[0], 'prose')
        self.assertEqual(ci_scope.classify(edit(RECAP))[0], 'year recap')
        for other in (RECAP, b'docs/plans/release-notes.md', b'docs/development.md',
                      b'README.md', b'docs/plans/unusual\npath.md', b'scripts/ci_scope.py',
                      b'plugins/charts/year-recap-entry.tsx', b'packages/contracts/index.ts'):
            self.assertEqual(ci_scope.classify(edit(PROSE) + edit(other))[0], 'full', other)
        for diff in (b'', edit(PROSE)[:-1], edit(PROSE) * 2, edit(PROSE, b'100644 100755'),
                     edit(PROSE, b'120000 120000'), edit(PROSE, b'000000 100644', b'A'),
                     edit(PROSE, b'100644 000000', b'D'), edit(PROSE, status=b'R100') + RECAP + b'\0'):
            self.assertEqual(ci_scope.classify(diff)[0], 'full', diff)
        for count in (2, 0, '1', True):
            self.assertEqual(ci_scope.classify(edit(PROSE), count)[0], 'full')

    def test_ambiguous_events_cannot_narrow_verification(self):
        for event in ({}, None, {'action': 'edited'}, payload(head='--help'),
                      payload() | {'action': 'new_action'}):
            self.assertEqual(ci_scope.observe(event, 'a/b')[0], 'full')
        for change in ({'head': {'repo': {'full_name': 'fork/b'}}}, {'base': {'ref': 'other'}},
                       {'labels': None}, {'labels': [{}]}, {'labels': [{'name': 'verify-containers'}]},
                       {'labels': [{'name': 'verify-full'}]}):
            event = payload()
            event['pull_request'].update(change)
            self.assertEqual(ci_scope.observe(event, 'a/b')[0], 'full')
        for history in ([b'true'], [b'false', b''], [b'false', b'a\nb\n'], [OSError()]):
            with patch.object(ci_scope, 'git', side_effect=history):
                self.assertEqual(ci_scope.observe(payload(), 'a/b')[0], 'full')

    def test_real_pr_diff_includes_earlier_commits_and_excludes_later_base_changes(self):
        with tempfile.TemporaryDirectory() as root:
            def git(*args):
                return subprocess.check_output(['git', '-c', 'user.name=CI', '-c',
                    'user.email=ci@example.invalid', '-c', 'commit.gpgsign=false', *args], cwd=root)

            def commit(path, value):
                target = Path(root, path)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(value)
                git('add', '.')
                git('commit', '-qm', 'fixture')
                return git('rev-parse', 'HEAD').decode().strip()

            git('init', '-q', '-b', 'main')
            common = commit(PROSE.decode(), 'before')
            base = commit('unrelated', 'on main')
            git('checkout', '-qb', 'topic', common)
            with patch.object(ci_scope, 'git', git):
                event = payload(base, commit(PROSE.decode(), 'after'))
                event['action'] = 'reopened'
                self.assertEqual(ci_scope.observe(event, 'a/b')[0], 'prose')
                del event['pull_request']['changed_files']
                self.assertEqual(ci_scope.observe(event, 'a/b')[0], 'prose')
                event['pull_request']['changed_files'] = None
                self.assertEqual(ci_scope.observe(event, 'a/b')[0], 'prose')
                commit('code.ts', 'code')
                event = payload(base, commit(PROSE.decode(), 'prose again'))
                event['pull_request']['changed_files'] = 2
                self.assertEqual(ci_scope.observe(event, 'a/b')[0], 'full')

    def test_workflow_observes_base_policy_without_outputs(self):
        workflow = (Path(__file__).resolve().parents[2] / '.github/workflows/verify.yml').read_text()
        scan = workflow.split('  publication-scan:\n')[1].split('python3 -m unittest')[0]
        self.assertIn('fetch-depth: 0', scan)
        self.assertIn('git show "$BASE_SHA:scripts/ci_scope.py"', scan)
        self.assertIn('| python3 -I -', scan)
        self.assertIn('GITHUB_STEP_SUMMARY', scan)
        self.assertNotIn('GITHUB_OUTPUT', scan)
