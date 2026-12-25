"""Exercise the actual Actions shell snippets against isolated Git and GitHub fixtures."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import textwrap
import unittest

WORKFLOWS = Path(__file__).resolve().parents[2] / '.github/workflows'
VERIFY = (WORKFLOWS / 'verify.yml').read_text()
REVIEW = (WORKFLOWS / 'ui-evidence.yml').read_text()
PULL = dict(number=42, state='open', head=dict(sha='a' * 40),
            base=dict(sha='b' * 40, ref='stack/parent'), body='first', body_html='first')
RULES = [dict(type='required_status_checks', parameters=dict(required_status_checks=[
    dict(context='ui-evidence', integration_id=15368)]))]


def script(workflow, title):
    step = workflow.split('- name: ' + title, 1)[1].split('        run: |\n', 1)[1]
    return textwrap.dedent(re.split(r'\n(?=\S| {1,8}\S)', step, maxsplit=1)[0])


class ScreenshotWorkflow(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.output = self.root / 'out'
        self.event = self.root / 'event.json'

    def execute(self, command, api=None, success=True, **extra):
        self.output.write_text('')
        env = dict(PATH=os.environ['PATH'], GITHUB_OUTPUT=str(self.output), RUNNER_TEMP=str(self.root),
                   GITHUB_EVENT_PATH=str(self.event), GITHUB_REPOSITORY='owner/repo', PR_NUMBER='42',
                   RESPONSE=json.dumps(api) if api is not None else '', **extra)
        fake = '''gh() {
          [[ "$1" == api && -n "$RESPONSE" ]] || return 1
          case "$2" in
            repos/owner/repo/rules/branches/stack%2Fparent|repos/owner/repo/pulls/42) printf '%s' "$RESPONSE" ;;
            *) return 1 ;;
          esac
        }
        '''
        result = subprocess.run(['bash', '-eo', 'pipefail', '-c', fake + command],
                                cwd=self.root, env=env, text=True, capture_output=True)
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        return dict(line.split('=', 1) for line in self.output.read_text().splitlines())

    def route(self, changes, action='edited', rules=RULES):
        self.event.write_text(json.dumps(dict(action=action, changes=changes, pull_request=PULL)))
        return self.execute(script(VERIFY, 'Identify metadata edits'), rules)

    def test_only_known_metadata_is_lightweight_after_enforcement(self):
        for changes in [{'title': {'from': 'a'}}, {'body': {'from': None}},
                        {'title': {'from': 'a'}, 'body': {'from': 'old gallery'}}]:
            self.assertEqual(self.route(changes), dict(independent='true', metadata='true'))
        for action in ['opened', 'reopened', 'synchronize', 'ready_for_review', 'converted_to_draft']:
            self.assertNotIn('metadata', self.route({'body': {'from': 'a'}}, action))
        for changes in [None, {}, {'body': {}}, {'base': {'ref': {'from': 'old'}}},
                        {'body': {'from': 'a'}, 'unknown': {'from': 'b'}}]:
            self.assertNotIn('metadata', self.route(changes))

    def test_legacy_gate_and_tooling_exception(self):
        for rules in [None, [], json.loads(json.dumps(RULES).replace('15368', '9999'))]:
            self.assertEqual(self.route({'body': {'from': ''}}, rules=rules), dict(legacy='true'))

        def git(*args):
            return subprocess.check_output(['git', *args], cwd=self.root, text=True).strip()

        self.root = self.root / 'repo'
        self.root.mkdir()
        git('init', '-q')
        (self.root / 'README.md').touch()

        def commit():
            git('add', '.')
            git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
                '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture')
            return git('rev-parse', 'HEAD')

        base = commit()
        (self.root / 'scripts').mkdir()
        (self.root / 'scripts/ci.ts').touch()
        legacy = script(VERIFY, 'Allow tooling-only edits')
        self.assertEqual(self.execute(legacy, UI_BASE_SHA=base, UI_HEAD_SHA=commit()),
                         dict(metadata='true'))
        (self.root / 'apps').mkdir()
        (self.root / 'apps/page.tsx').touch()
        self.assertEqual(self.execute(legacy, UI_BASE_SHA=base, UI_HEAD_SHA=commit()), {})

    def test_rapid_edits_push_retarget_and_unavailable_metadata(self):
        start = script(REVIEW, 'Read current PR')
        finish = script(REVIEW, 'Reject stale')
        self.execute(start, success=False)
        second = dict(PULL, body='second')
        latest = dict(PULL, body='corrected')
        for earlier in [PULL, second]:
            snapshot = self.execute(start, earlier)['snapshot']
            self.execute(finish, latest, success=False, SNAPSHOT=snapshot, RESULT='success')
        snapshot = self.execute(start, latest)['snapshot']
        self.execute(finish, latest, SNAPSHOT=snapshot, RESULT='success')
        for result in ['failure', 'cancelled', 'skipped']:
            self.execute(finish, latest, success=False, SNAPSHOT=snapshot, RESULT=result)
        for changed in [None, {k: v for k, v in latest.items() if k != 'body_html'},
                        dict(latest, head=dict(sha='c' * 40)), dict(latest, state='closed'),
                        dict(latest, base=dict(PULL['base'], ref='main')),
                        dict(latest, base=dict(PULL['base'], sha='d' * 40))]:
            self.execute(finish, changed, success=False, SNAPSHOT=snapshot, RESULT='success')

    def test_metadata_runs_cannot_supply_a_required_code_check(self):
        self.assertIn("github.event.action == 'edited' && github.run_id", VERIFY)
        for job in ['verify', 'publication-security', 'container-installation']:
            header = VERIFY.split('\n  ' + job + ':\n')[1].split('runs-on:')[0]
            self.assertIn(f"needs.route.outputs.metadata == 'true' && 'metadata-only ({job})' || '{job}'", header)
            self.assertIn('route', header.split('needs:')[1])
            self.assertTrue('if: *full' in header or "if: always() && needs.route.outputs.metadata != 'true'" in header)
        for job in ['check', 'local-setup-rehearsal', 'integration', 'e2e', 'container-build']:
            self.assertIn(f'\n  {job}:\n    needs: route\n    if: ', VERIFY)
        self.assertIn("if: &full needs.route.outputs.metadata != 'true'", VERIFY)
        self.assertIn("branches: [main]\n    tags: ['v*']", VERIFY)
        self.assertIn('needs: [verify, publication-security, container-installation, container-build]', VERIFY)
