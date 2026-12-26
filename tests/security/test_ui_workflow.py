"""Exercise the actual Actions shell snippets against isolated Git and GitHub fixtures."""
from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import textwrap
import unittest
from unittest.mock import patch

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

    def test_metadata_runs_retain_three_static_gates_even_on_routing_failure(self):
        self.assertIn("github.event.action == 'edited' && github.run_id", VERIFY)
        self.assertIn("metadata: ${{ steps.reuse.outputs.source != '' }}", VERIFY)
        self.assertIn("if: github.run_attempt == '1' && (steps.rules.outputs.metadata", VERIFY)
        for job in ['verify', 'publication-security', 'container-installation']:
            text = VERIFY.split('\n  ' + job + ':\n')[1].split('run: exit 1')[0]
            self.assertTrue(text.startswith('    if: always()\n    needs: ['))
            self.assertIn('route]', text)
            self.assertIn("needs.route.result != 'success' || (needs.route.outputs.metadata != 'true'", text)
        for job in ['check', 'local-setup-rehearsal', 'integration', 'e2e', 'container-build', 'publication-scan']:
            self.assertIn(f'\n  {job}:\n    needs: route\n    if: ', VERIFY)
        self.assertIn("if: &full needs.route.outputs.metadata != 'true'", VERIFY)
        self.assertIn("branches: [main]\n    tags: ['v*']", VERIFY)
        self.assertIn('needs: [verify, publication-security, container-installation, container-build]', VERIFY)


class ReuseFullVerification(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.event = Path(temp.name) / 'event.json'
        self.event.write_text(json.dumps(dict(pull_request=PULL)))
        self.output = Path(temp.name) / 'out'
        self.current = PULL
        self.run = dict(id=10, run_number=1, run_attempt=2, event='pull_request',
                        head_sha=PULL['head']['sha'], pull_requests=[PULL], status='completed',
                        conclusion='success', display_title='Route edit for PR 42')
        self.runs = [self.run]
        self.jobs = [
            dict(name=name, run_id=10, run_attempt=2, head_sha=self.run['head_sha'],
                 status='completed', conclusion='success')
            for name in ['route', 'verify', 'publication-security', 'container-installation',
                         'check', 'container-build', 'publication-scan']
        ]
        self.jobs[0]['steps'] = [dict(name='Full verification for PR 42 on stack/parent at ' + 'b' * 40,
                                      conclusion='success')]

    def api(self, args, timeout):
        path = args[2].removeprefix('repos/owner/repo/')
        if path == 'pulls/42':
            value = self.current
        elif path == f'actions/workflows/verify.yml/runs?event=pull_request&head_sha={self.run["head_sha"]}&per_page=100':
            value = dict(total_count=len(self.runs), workflow_runs=self.runs)
        elif path == 'actions/runs/10/attempts/2/jobs?per_page=100':
            value = dict(total_count=len(self.jobs), jobs=self.jobs)
        elif path == 'actions/runs/11/attempts/2/jobs?per_page=100':
            jobs = [dict(job, run_id=11, conclusion='skipped' if i >= 4 else 'success')
                    for i, job in enumerate(self.jobs)]
            jobs[0]['steps'] = [dict(name='unresolved skipped expression', conclusion='skipped'),
                                dict(name='Confirm prior full verification', conclusion='success')]
            value = dict(total_count=len(jobs), jobs=jobs)
        elif path == 'actions/runs/10':
            value = self.run
        else:
            self.fail(f'Unexpected endpoint {path}')
        return json.dumps(value).encode()

    def confirm(self, sleep=None, containers='true'):
        body = script(VERIFY, 'Confirm prior full verification').split("<<'PY'\n")[1].split('\nPY')[0]
        self.output.write_text('')
        with (patch.dict(os.environ, GITHUB_REPOSITORY='owner/repo', GITHUB_RUN_NUMBER='3',
                         GITHUB_OUTPUT=str(self.output), GITHUB_EVENT_PATH=str(self.event),
                         CONTAINERS=containers),
              patch.object(subprocess, 'check_output', side_effect=self.api),
              patch('time.sleep', side_effect=sleep),
              redirect_stdout(StringIO())):
            exec(compile(body, 'verify.yml', 'exec'), {})
        return self.output.read_text().strip()

    def test_waits_for_actual_latest_attempt_and_never_chains_an_edit(self):
        receipt = dict(self.run, id=11, run_number=2)
        self.runs.append(receipt)
        self.jobs.extend([dict(name='e2e (matrix)', conclusion='skipped')] * 2)
        self.run['status'] = 'in_progress'
        delays = []

        def complete(delay):
            delays.append(delay)
            self.run['status'] = 'completed'

        self.assertEqual(self.confirm(complete), 'source=10')
        self.assertEqual(delays, [10])
        self.runs = [receipt]
        self.assertEqual(self.confirm(), '')

    def test_a_deferred_container_tier_is_reusable_evidence_but_never_covers_an_opt_in(self):
        build = next(job for job in self.jobs if job['name'] == 'container-build')
        build['conclusion'] = 'skipped'
        # An ordinary pull request defers the tier, so its receipt stays valid.
        self.assertEqual(self.confirm(containers='false'), 'source=10')
        # Opting in afterwards must start a full run, not reuse or hard-fail.
        self.assertEqual(self.confirm(containers='true'), '')
        build['conclusion'] = 'success'
        for applies in ['true', 'false']:
            self.assertEqual(self.confirm(containers=applies), 'source=10')
        # Any other missing evidence still rejects the run outright.
        for name in ['check', 'publication-scan', 'container-installation']:
            job = next(item for item in self.jobs if item['name'] == name)
            job['conclusion'] = 'skipped'
            for applies in ['true', 'false']:
                with self.assertRaises(SystemExit):
                    self.confirm(containers=applies)
            job['conclusion'] = 'success'
        # A failed container build is a failure, never a deferral.
        build['conclusion'] = 'failure'
        with self.assertRaises(SystemExit):
            self.confirm(containers='true')

    def test_no_proven_revision_falls_back_to_full(self):
        for pr in [[], [dict(PULL, number=43)], [dict(PULL, base=dict(PULL['base'], ref='main'))],
                   [dict(PULL, base=dict(PULL['base'], sha='c' * 40))]]:
            self.runs = [dict(self.run, pull_requests=pr)]
            self.assertEqual(self.confirm(), '')
        self.runs = [self.run]
        self.jobs[0]['steps'][0]['name'] = 'Full verification at a different event-time base'
        self.assertEqual(self.confirm(), '')

    def test_failed_cancelled_skipped_and_stale_results_never_approve(self):
        for outcome in ['failure', 'cancelled', 'timed_out', 'skipped']:
            self.runs = [self.run, dict(self.run, id=11, run_number=2, conclusion=outcome)]
            with self.assertRaises(SystemExit):
                self.confirm()
        self.runs = [self.run]
        for job in self.jobs:
            for field, value in [('conclusion', 'skipped'), ('status', 'in_progress'),
                                 ('head_sha', 'd' * 40), ('run_attempt', 1)]:
                # Only a deliberately deferred container tier falls back quietly.
                deferred = job['name'] == 'container-build' and (field, value) == ('conclusion', 'skipped')
                with patch.dict(job, {field: value}):
                    if deferred:
                        self.assertEqual(self.confirm(), '')
                        continue
                    with self.assertRaises(SystemExit):
                        self.confirm()
        self.current = dict(PULL, head=dict(sha='e' * 40))
        with self.assertRaisesRegex(SystemExit, 'PR changed'):
            self.confirm()

    def test_duplicates_of_a_gate_are_ambiguous(self):
        self.jobs.append(self.jobs[1])
        with self.assertRaisesRegex(SystemExit, 'Ambiguous'):
            self.confirm()

    def test_wait_is_bounded(self):
        self.run['status'] = 'in_progress'
        with self.assertRaisesRegex(SystemExit, 'Timed out'):
            self.confirm()
