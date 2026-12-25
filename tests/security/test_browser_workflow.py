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
E2E = VERIFY.split('\n  e2e:\n')[1].split('\n  verify:\n')[0]
ORDINARY = re.search(r'ORDINARY: (\S+)', ROUTE)[1]
NATIVE = ('current', ['1/4', '2/4', '3/4', '4/4'])
FIVE = ('balanced', ['1/5', '2/5', '3/5', '4/5', '5/5'])


def select(event, ref, requested='', ordinary=ORDINARY):
    with tempfile.TemporaryDirectory() as root:
        output = Path(root) / 'output'
        env = dict(PATH=os.environ['PATH'], GITHUB_OUTPUT=str(output), GITHUB_EVENT_NAME=event,
                   GITHUB_REF=ref, REQUESTED=requested, ORDINARY=ordinary)
        subprocess.run(['bash', '-ec', ROUTE.split('run: |\n')[1]], cwd=root, env=env,
                       check=True, capture_output=True)
        values = dict(line.split('=', 1) for line in output.read_text().splitlines())
        return values['strategy'], json.loads(values['shards'])


class BrowserWorkflow(unittest.TestCase):
    def test_pr_merge_ref_and_main_push_use_the_same_setting_including_rollback(self):
        self.assertIn(ORDINARY, ('current', 'balanced-5'))
        for event, ref in [('pull_request', 'refs/pull/42/merge'), ('push', 'refs/heads/main')]:
            self.assertEqual(select(event, ref, ordinary='balanced-5'), FIVE)
            self.assertEqual(select(event, ref, ordinary='current'), NATIVE)

    def test_manual_choices_only_apply_to_branches_and_tags_stay_native(self):
        branch = 'refs/heads/pilot'
        self.assertIn('REQUESTED: ${{ inputs.browser_strategy }}', ROUTE)
        for choice, expected in [('current', NATIVE), ('balanced', ('balanced', NATIVE[1])), ('balanced-5', FIVE)]:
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
        self.assertIn("id: demo\n        if: matrix.composition == 'default' && (matrix.shard == '1/4' || matrix.shard == '1/5')", E2E)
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
