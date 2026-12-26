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
    .split('      - name:')[0]
E2E = VERIFY.split('\n  e2e:\n')[1].split('\n  verify:\n')[0]
ORDINARY = re.search(r'ORDINARY: (\S+)', ROUTE)[1]
NATIVE = ('current', ['1/4', '2/4', '3/4', '4/4'])
FIVE = ('balanced', ['1/5', '2/5', '3/5', '4/5', '5/5'])
EIGHT = ('balanced', [f'{index}/8' for index in range(1, 9)])


def select(event, ref, requested='', ordinary=ORDINARY):
    with tempfile.TemporaryDirectory() as root:
        output = Path(root) / 'output'
        env = dict(PATH=os.environ['PATH'], GITHUB_OUTPUT=str(output), GITHUB_EVENT_NAME=event,
                   GITHUB_REF=ref, REQUESTED=requested, ORDINARY=ordinary)
        subprocess.run(['bash', '-ec', ROUTE.split('run: |\n')[1]], cwd=root, env=env,
                       check=True, capture_output=True)
        values = dict(line.split('=', 1) for line in output.read_text().splitlines())
        return values['strategy'], json.loads(values['shards'])


def tier(event, labels=None):
    with tempfile.TemporaryDirectory() as root:
        output = Path(root) / 'output'
        payload = Path(root) / 'event.json'
        pull = {'labels': [{'name': name} for name in labels]} if labels is not None else None
        payload.write_text(json.dumps({'pull_request': pull} if pull else {}))
        env = dict(PATH=os.environ['PATH'], GITHUB_OUTPUT=str(output), GITHUB_EVENT_NAME=event,
                   GITHUB_EVENT_PATH=str(payload))
        subprocess.run(['bash', '-ec', TIER.split('run: |\n')[1]], cwd=root, env=env,
                       check=True, capture_output=True)
        values = dict(line.split('=', 1) for line in output.read_text().splitlines())
        return values['applies']


class BrowserWorkflow(unittest.TestCase):
    def test_pr_merge_ref_and_main_push_use_the_same_setting_including_rollback(self):
        for event, ref in [('pull_request', 'refs/pull/42/merge'), ('push', 'refs/heads/main')]:
            self.assertEqual(select(event, ref), EIGHT)
            self.assertEqual(select(event, ref, ordinary='balanced-5'), FIVE)
            self.assertEqual(select(event, ref, ordinary='current'), NATIVE)

    def test_manual_choices_only_apply_to_branches_and_tags_stay_native(self):
        branch = 'refs/heads/pilot'
        self.assertIn('REQUESTED: ${{ inputs.browser_strategy }}', ROUTE)
        for choice, expected in [('current', NATIVE), ('balanced', ('balanced', NATIVE[1])),
                                ('balanced-5', FIVE), ('balanced-8', EIGHT)]:
            self.assertEqual(select('workflow_dispatch', branch, choice), expected)
        with self.assertRaises(subprocess.CalledProcessError):
            select('workflow_dispatch', branch, 'invalid')
        for event in ('workflow_dispatch', 'push'):
            self.assertEqual(select(event, 'refs/tags/v1.0.0', 'balanced-5', 'balanced-5'), NATIVE)

    def test_matrix_and_planner_share_the_route_and_only_first_shards_run_demo(self):
        for key in ('strategy', 'shards'):
            self.assertIn('browser_' + key + ': ${{ steps.browsers.outputs.' + key + ' }}', VERIFY)
        self.assertIn('shard: ${{ fromJSON(needs.route.outputs.browser_shards) }}', E2E)
        self.assertIn('STRATEGY: ${{ needs.route.outputs.browser_strategy }}', E2E)
        self.assertIn('default ${{ matrix.shard }} "$STRATEGY"', E2E)
        self.assertEqual(E2E.count('public-demo 1/1 current'), 1)
        self.assertIn("id: demo\n        if: matrix.composition == 'default' && "
                      "(matrix.shard == '1/4' || matrix.shard == '1/5' || matrix.shard == '1/8')", E2E)
        for _, shards in (NATIVE, FIVE, EIGHT):
            self.assertEqual(sum(shard.startswith('1/') for shard in shards), 1)
        for project in ('desktop', 'mobile', 'offline-iphone'):
            composition = 'default' if project == 'offline-iphone' else 'without-printable-week'
            self.assertIn(f"- project: {project}\n            composition: {composition}\n            shard: '1/1'", E2E)

    def test_metadata_skips_the_matrix_but_browser_failures_block_full_verification(self):
        self.assertIn("if: &full needs.route.outputs.metadata != 'true'", VERIFY)
        self.assertTrue(E2E.startswith('    needs: route\n    if: *full\n'))
        self.assertNotIn('continue-on-error', E2E)
        gate = VERIFY.split('\n  verify:\n')[1].split('\n  publication-security:\n')[0]
        self.assertIn('if: always()\n    needs: [check, local-setup-rehearsal, integration, e2e, route]', gate)
        self.assertIn("needs.route.outputs.metadata != 'true' && (contains(needs.*.result, 'failure')", gate)
        self.assertIn('run: exit 1', gate)

    def test_container_tier_runs_off_pull_requests_unless_a_label_opts_in(self):
        self.assertEqual(tier('push'), 'true')
        self.assertEqual(tier('workflow_dispatch'), 'true')
        self.assertEqual(tier('pull_request', []), 'false')
        self.assertEqual(tier('pull_request', ['documentation']), 'false')
        self.assertEqual(tier('pull_request', ['verify-containers']), 'true')
        self.assertEqual(tier('pull_request', ['documentation', 'verify-containers']), 'true')
        # A pull request payload without labels must never widen the tier.
        self.assertEqual(tier('pull_request'), 'false')

    def test_container_jobs_and_their_gate_follow_the_tier(self):
        build = VERIFY.split('\n  container-build:\n')[1].split('\n  container-rehearsal:\n')[0]
        self.assertIn("    if: needs.route.outputs.metadata != 'true' && "
                      "needs.route.outputs.containers == 'true'\n", build)
        rehearsal = VERIFY.split('\n  container-rehearsal:\n')[1] \
            .split('\n  container-installation:\n')[0]
        # The rehearsals carry no condition, so a deferred build skips them all.
        self.assertIn('needs: container-build\n', rehearsal)
        self.assertNotIn('\n    if:', rehearsal)
        gate = VERIFY.split('\n  container-installation:\n')[1].split('\n  container-profile:\n')[0]
        self.assertIn("if: needs.route.result != 'success' || "
                      "(needs.route.outputs.metadata != 'true' && "
                      "needs.route.outputs.containers == 'true' && "
                      "(contains(needs.*.result, 'failure')", gate)
        self.assertIn('run: exit 1', gate)
        self.assertIn("if: needs.route.outputs.containers != 'true' && "
                      "needs.route.outputs.metadata != 'true'\n", gate)
        self.assertIn('containers: ${{ steps.containers.outputs.applies }}', VERIFY)
        # Releases keep every container gate.
        publish = VERIFY.split('\n  publish-release:\n')[1]
        self.assertIn('needs: [verify, publication-security, container-installation, '
                      'container-build]', publish)
