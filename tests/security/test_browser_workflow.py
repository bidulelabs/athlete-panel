"""Run the workflow's browser choice against synthetic GitHub events."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

VERIFY = (Path(__file__).resolve().parents[2] / '.github/workflows/verify.yml').read_text()
ROUTE = VERIFY.split('- name: Select browser shards\n')[1].split('      - name:')[0]
TIER = VERIFY.split('- name: Decide whether container verification applies to this event\n')[1] \
    .split('\n  check:')[0]
E2E = VERIFY.split('\n  e2e:\n')[1].split('\n  verify:\n')[0]
ORDINARY = re.search(r'ORDINARY: (\S+)', ROUTE)[1]
NATIVE = ('current', ['1/4', '2/4', '3/4', '4/4'])
EIGHT = ('balanced', [f'{index}/8' for index in range(1, 9)])


def select(event, ref, requested='', ordinary=ORDINARY, *, pull=None):
    with tempfile.TemporaryDirectory() as root:
        output = Path(root) / 'output'
        payload = Path(root) / 'event.json'
        payload.write_text(json.dumps({'pull_request': pull} if pull is not None else {}))
        env = dict(PATH=os.environ['PATH'], GITHUB_OUTPUT=str(output), GITHUB_EVENT_NAME=event,
                   GITHUB_REF=ref, GITHUB_EVENT_PATH=str(payload), REQUESTED=requested, ORDINARY=ordinary)
        subprocess.run(['bash', '-ec', ROUTE.split('run: |\n')[1]], cwd=root, env=env,
                       check=True, capture_output=True)
        values = dict(line.split('=', 1) for line in output.read_text().splitlines())
        return values['strategy'], json.loads(values['shards'])


def tier(event, labels=None, *, pull=None):
    with tempfile.TemporaryDirectory() as root:
        output = Path(root) / 'output'
        payload = Path(root) / 'event.json'
        if labels is not None:
            pull = {'labels': [{'name': name} for name in labels]}
        payload.write_text(json.dumps({'pull_request': pull} if pull is not None else {}))
        env = dict(PATH=os.environ['PATH'], GITHUB_OUTPUT=str(output), GITHUB_EVENT_NAME=event,
                   GITHUB_EVENT_PATH=str(payload))
        subprocess.run(['bash', '-ec', TIER.split('run: |\n')[1]], cwd=root, env=env,
                       check=True, capture_output=True)
        values = dict(line.split('=', 1) for line in output.read_text().splitlines())
        return values['applies']


class BrowserWorkflow(unittest.TestCase):
    def test_publication_scan_keeps_full_history_and_browser_jobs_need_no_api_token(self):
        scan = VERIFY.split('\n  publication-scan:\n')[1].split('python3 -m unittest')[0]
        self.assertIn('fetch-depth: 0', scan)
        self.assertIn('persist-credentials: false', scan)
        self.assertNotIn('actions: read', E2E)
        self.assertNotIn('GH_TOKEN', E2E)

    def test_untrusted_or_unavailable_diff_metadata_does_not_reduce_pr_verification(self):
        for event in [{'head': {'repo': {'fork': True}}}, {'changed_files': 0}, {'base': {}}, {}]:
            with self.subTest(event=event):
                self.assertEqual(select('pull_request', 'refs/pull/42/merge', pull=event),
                                 select('push', 'refs/heads/main'))

    def test_pr_merge_ref_and_main_push_use_the_same_setting_including_rollback(self):
        for event, ref in [('pull_request', 'refs/pull/42/merge'), ('push', 'refs/heads/main')]:
            self.assertEqual(select(event, ref), EIGHT)
            self.assertEqual(select(event, ref, ordinary='current'), NATIVE)

    def test_manual_choices_only_apply_to_branches_and_tags_stay_native(self):
        branch = 'refs/heads/pilot'
        self.assertIn('REQUESTED: ${{ inputs.browser_strategy }}', ROUTE)
        for choice, expected in [('current', NATIVE), ('balanced-8', EIGHT)]:
            self.assertEqual(select('workflow_dispatch', branch, choice), expected)
        for choice in ('balanced', 'balanced-5', 'invalid'):
            with self.assertRaises(subprocess.CalledProcessError):
                select('workflow_dispatch', branch, choice)
        for event in ('workflow_dispatch', 'push'):
            self.assertEqual(select(event, 'refs/tags/v1.0.0', 'balanced-8', 'balanced-8'), NATIVE)

    def test_matrix_and_planner_share_the_route_and_only_first_shards_run_demo(self):
        for key in ('strategy', 'shards'):
            self.assertIn('browser_' + key + ': ${{ steps.browsers.outputs.' + key + ' }}', VERIFY)
        self.assertIn('shard: ${{ fromJSON(needs.route.outputs.browser_shards) }}', E2E)
        self.assertIn('STRATEGY: ${{ needs.route.outputs.browser_strategy }}', E2E)
        self.assertIn('default ${{ matrix.shard }} "$STRATEGY"', E2E)
        self.assertEqual(E2E.count('public-demo 1/1 current'), 1)
        self.assertIn("id: demo\n        if: matrix.composition == 'default' && "
                      "matrix.project != 'offline-iphone' && startsWith(matrix.shard, '1/')", E2E)
        for _, shards in (NATIVE, EIGHT):
            self.assertEqual(sum(shard.startswith('1/') for shard in shards), 1)
        for project in ('desktop', 'mobile', 'offline-iphone'):
            composition = 'default' if project == 'offline-iphone' else 'without-printable-week'
            self.assertIn(f"- project: {project}\n            composition: {composition}\n            shard: '1/1'", E2E)

    def test_edits_and_retargets_run_fresh_checks_without_cancelling_code(self):
        triggers = VERIFY.split('  pull_request:')[1].split('  workflow_dispatch:')[0]
        self.assertIn('[opened, synchronize, reopened, edited, ready_for_review, converted_to_draft]', triggers)
        self.assertNotIn('paths', triggers)
        self.assertIn("github.event.action == 'edited' && 'edit' || 'code'", VERIFY)
        route = VERIFY.split('  route:')[1].split('\n  check:')[0]
        self.assertIn('permissions: {}', route)
        for obsolete in ['outputs.metadata', 'ui:check', 'pull-requests: read', 'github.event.changes']:
            self.assertNotIn(obsolete, VERIFY)
        for job in ['check', 'local-setup-rehearsal', 'integration', 'e2e', 'publication-scan']:
            definition = VERIFY.split('\n  ' + job + ':\n')[1].split('    steps:')[0]
            self.assertNotIn('\n    if:', '\n' + definition, job)

    def test_required_gates_reject_unsuccessful_dependencies(self):
        self.assertNotIn('continue-on-error', E2E)
        for name, dependencies in [('verify', ['check', 'local-setup-rehearsal', 'integration', 'e2e', 'route']),
                                   ('publication-security', ['publication-scan', 'route'])]:
            gate = VERIFY.split('\n  ' + name + ':\n')[1].split('\n\n')[0]
            self.assertIn('if: always()', gate)
            self.assertIn('needs: [' + ', '.join(dependencies) + ']', gate)
            for dependency in dependencies:
                self.assertIn(f"needs.{dependency}.result != 'success'", gate)
            self.assertIn('run: exit 1', gate)

    def test_container_tier_runs_off_pull_requests_unless_a_label_opts_in(self):
        self.assertEqual(tier('push'), 'true')
        self.assertEqual(tier('workflow_dispatch'), 'true')
        self.assertEqual(tier('pull_request', []), 'false')
        self.assertEqual(tier('pull_request', ['documentation']), 'false')
        self.assertEqual(tier('pull_request', ['verify-containers']), 'true')
        self.assertEqual(tier('pull_request', ['documentation', 'verify-containers']), 'true')

    def test_bad_labels_cannot_silently_change_the_container_tier(self):
        for pull in [{}, {'labels': None}, {'labels': 'invalid'}, {'labels': [{}]},
                     {'labels': [{'name': ''}]}, {'labels': [{'name': False}]}]:
            with self.subTest(pull=pull), self.assertRaises(subprocess.CalledProcessError):
                tier('pull_request', pull=pull)

    def test_container_jobs_and_their_gate_follow_the_tier(self):
        build = VERIFY.split('\n  container-build:\n')[1].split('\n  container-rehearsal:\n')[0]
        self.assertIn("    if: needs.route.outputs.containers == 'true'\n", build)
        rehearsal = VERIFY.split('\n  container-rehearsal:\n')[1] \
            .split('\n  container-installation:\n')[0]
        # The rehearsals carry no condition, so a deferred build skips them all.
        self.assertIn('needs: container-build\n', rehearsal)
        self.assertNotIn('\n    if:', rehearsal)
        gate = VERIFY.split('\n  container-installation:\n')[1].split('\n  container-profile:\n')[0]
        self.assertIn('if: always()', gate)
        for key in ['route.result', 'route.outputs.containers', 'container-build.result',
                    'container-rehearsal.result']:
            self.assertIn('${{ needs.' + key + ' }}', gate)
        command = gate.split('run: |\n')[1].split('      - name:')[0]

        def passes(event='pull_request', route='success', tier='true', build='success', checks='success'):
            env = dict(GITHUB_EVENT_NAME=event, ROUTE=route, TIER=tier, BUILD=build, REHEARSALS=checks)
            return subprocess.run(['bash', '-ec', command], env=env, capture_output=True).returncode == 0

        deferred = dict(tier='false', build='skipped', checks='skipped')
        self.assertTrue(passes(**deferred))
        for event in ['push', 'workflow_dispatch']:
            self.assertTrue(passes(event))
            self.assertFalse(passes(event, **deferred))
        self.assertTrue(passes())
        for result in ['', 'skipped', 'failure', 'cancelled']:
            self.assertFalse(passes(route=result))
            self.assertFalse(passes(route=result, **deferred))
            self.assertFalse(passes(build=result))
            self.assertFalse(passes(checks=result))
        self.assertFalse(passes(tier=''))
        self.assertFalse(passes(tier='false'))
        self.assertFalse(passes(tier='false', build='failure', checks='skipped'))
        self.assertIn('containers: ${{ steps.containers.outputs.applies }}', VERIFY)
        # Releases keep every container gate.
        publish = VERIFY.split('\n  publish-release:\n')[1]
        self.assertIn('needs: [verify, publication-security, container-installation, '
                      'container-build]', publish)
