"""Exercise the actual candidate, profiling and timing paths using synthetic inputs."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / '.github/workflows/verify.yml').read_text()


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / (name + '.py'))
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    return script


ci = module('release-ci')
hosted = module('rehearse-hosted')
packaging = module('packaging-fixtures')


class ContainerVerification(unittest.TestCase):
    def test_synthetic_upgrade_cache_is_optional_and_local(self):
        with tempfile.TemporaryDirectory() as root:
            candidate = hosted.upgrade_source(Path(root))
            self.assertTrue((candidate / 'plugins/athlete/migrations/990-hosted-rehearsal.sql').is_file())
            self.assertTrue((candidate / 'personal-plugins/owner-example/client.tsx').is_file())
            with patch.dict(os.environ, {'GH_TOKEN': 'synthetic-only'}), \
                    patch.object(hosted.subprocess, 'run', side_effect=subprocess.TimeoutExpired('docker', 300)) as run:
                hosted.warm_upgrade(candidate, 'linux/amd64')
                self.assertEqual(run.call_args.args[0], ['docker', 'buildx', 'build', '--platform',
                                                        'linux/amd64', '--output=type=cacheonly', str(candidate)])
                self.assertNotIn('GH_TOKEN', run.call_args.kwargs['env'])
                self.assertTrue(run.call_args.kwargs['check'])

    def test_failed_rehearsal_records_failure_and_raises(self):
        with tempfile.TemporaryDirectory() as root, \
                patch.object(ci.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1)), \
                patch.object(ci, 'inspect', return_value={'Id': 'synthetic'}), \
                patch.object(ci.image_identity, 'identify', return_value={}):
            output = Path(root) / 'hosted.json'
            with self.assertRaisesRegex(ValueError, 'Container rehearsal failed'):
                ci.rehearse('hosted', 'a' * 40, output)
            self.assertEqual(json.loads(output.read_text())['result'], 'failed')

    @unittest.skipUnless(shutil.which('node'), 'Node required for the image inspection script')
    def test_packaging_probe_rejects_a_forbidden_file(self):
        with tempfile.TemporaryDirectory() as root:
            packaging_path = Path(root) / 'plugins/packaging-fixture/deep'
            packaging_path.mkdir(parents=True)
            (packaging_path / 'local.db').write_text('synthetic')
            with patch.object(sys, 'argv', ['packaging-fixtures.py', 'verify', '--image', 'synthetic']), \
                    patch.object(packaging.subprocess, 'run') as run:
                packaging.main()
                command = run.call_args_list[0].args[0]
            script = command[-2].replace("'/app/'", json.dumps(root + '/'))
            result = subprocess.run(['node', '-e', script, command[-1]], text=True, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Error: Private file included: plugins/packaging-fixture/deep/local.db', result.stderr)

    def test_cache_scope_and_fail_closed_dependencies(self):
        dockerfile = (ROOT / 'Dockerfile').read_text()
        self.assertLess(dockerfile.index('COPY package.json pnpm-lock.yaml'), dockerfile.index('RUN pnpm install'))
        self.assertLess(dockerfile.index('RUN pnpm install'), dockerfile.index('ARG ATHLETE_PANEL_COMMIT'))
        self.assertLess(dockerfile.index('ARG ATHLETE_PANEL_COMMIT'), dockerfile.index('RUN pnpm build'))
        self.assertIn("github.event_name == 'workflow_dispatch' && github.ref_type == 'branch'", WORKFLOW)
        self.assertEqual(WORKFLOW.count('docker build --no-cache="$NO_CACHE"'), 2)
        self.assertIn("ATHLETE_PANEL_CI_WARM_UPGRADE: ${{ env.NO_CACHE != 'true' }}", WORKFLOW)
        self.assertEqual(WORKFLOW.count('scripts/packaging-fixtures.py verify --image'), 2)
        self.assertEqual(WORKFLOW.count('scripts/release-ci.py export --commit'), 1)
        self.assertEqual(WORKFLOW.count('name: release-candidate'), 3)
        self.assertIn('needs: [container-build, container-rehearsal', WORKFLOW)
        self.assertIn('needs: [verify, publication-security, container-installation, container-build]', WORKFLOW)
        for kind in ci.REHEARSAL_KINDS:
            self.assertIn('- rehearsal: ' + kind + '\n', WORKFLOW)
        self.assertLess(WORKFLOW.index('scripts/release-ci.py verify'), WORKFLOW.index('scripts/release-ci.py rehearse'))

    @unittest.skipUnless(shutil.which('jq'), 'jq required for Actions timing')
    def test_parallel_jobs_report_wall_and_runner_time_separately(self):
        script = WORKFLOW.split('name: Report container critical path')[1].split("jq -er '")[1].split("' >>")[0]
        def job(name, start, end):
            return {'name': name, 'created_at': '2026-01-01T00:00:00Z',
                    'started_at': f'2026-01-01T00:00:{start:02}Z', 'completed_at': f'2026-01-01T00:00:{end:02}Z',
                    'conclusion': 'success', 'steps': []}
        data = {'jobs': [job('container-build', 1, 11), job('container-rehearsal (release)', 12, 42),
                         job('container-rehearsal (hosted)', 15, 35), job('container-profile (proposed)', 1, 59)]}
        output = subprocess.check_output(['jq', '-er', script], text=True, input=json.dumps(data))
        self.assertIn('last completion: 42s. Runner minutes: 1.', output)
        self.assertIn('hosted) | 15 | 20 |', output)
        self.assertNotIn('container-profile', output)

    def test_profile_requires_cache_hits_and_lockfile_invalidation(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'apps/web/app').mkdir(parents=True)
            for path in ('apps/web/app/layout.tsx', 'pnpm-lock.yaml', 'Dockerfile'):
                (root / path).write_text('synthetic\n')
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
            subprocess.run(['git', 'add', '.'], cwd=root, check=True)
            subprocess.run(['git', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
                            '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture'], cwd=root, check=True)
            docker = root / 'docker'
            docker.write_text("""#!/bin/bash
set -eu
test "$1 $2" = "buildx build"
test "$5" = linux/amd64
test "$6" = --output=type=cacheonly
test -e apps/web/app/layout.tsx
echo '#25 [runtime 1/5] RUN apk upgrade --no-cache'
echo '#24 [build  9/25] RUN pnpm install --frozen-lockfile'
echo '#25 CACHED'
if grep -q 'Synthetic lockfile' pnpm-lock.yaml; then
  echo "#24 $LOCK"
elif grep -q 'Synthetic container' apps/web/app/layout.tsx; then
  echo "#24 $APP"
elif [ -e "$MARKER" ]; then
  echo '#24 CACHED'
else
  touch "$MARKER"
  echo '#24 DONE 13.6s'
fi
""")
            docker.chmod(0o700)
            for version, app, lock, ok in [('baseline', 'DONE 14s', 'DONE 12s', True),
                                           ('baseline', 'CACHED', 'DONE 12s', True),
                                           ('proposed', 'CACHED', 'DONE 12s', True),
                                           ('proposed', 'DONE 14s', 'DONE 12s', False),
                                           ('proposed', 'CACHED', 'CACHED', False),
                                           ('proposed', 'CACHED', 'UNKNOWN', False)]:
                with self.subTest(version=version, app=app, lock=lock):
                    marker = root / 'started'
                    marker.unlink(missing_ok=True)
                    env = dict(PATH=str(root) + os.pathsep + os.environ['PATH'], APP=app, LOCK=lock,
                               GITHUB_STEP_SUMMARY=str(root / 'summary'), MARKER=str(marker))
                    result = subprocess.run(['bash', ROOT / 'scripts/profile-container-build.sh', version, 'HEAD'],
                                            text=True, cwd=root, env=env, capture_output=True)
                    self.assertEqual(result.returncode == 0, ok, result.stdout + result.stderr)
                    self.assertEqual((root / 'pnpm-lock.yaml').read_text(), 'synthetic\n')
                    self.assertEqual((root / 'apps/web/app/layout.tsx').read_text(), 'synthetic\n')
