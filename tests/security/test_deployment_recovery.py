"""Failure boundaries for the controller and exact-image CI handoff; no real services."""
import importlib.util
from contextlib import ExitStack
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / filename)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


hosted = module('hosted', 'hosted.py')
ci = module('release_ci', 'release-ci.py')
rehearsal = module('hosted_rehearsal', 'hosted_rehearsal.py')
COMMIT = 'a' * 40
IMAGE = 'sha256:' + 'b' * 64


class DeploymentRecovery(unittest.TestCase):
    def test_unchanged_ingress_readiness_outside_an_operation_does_not_reload(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root)
            ingress = Path(root) / 'Caddyfile'; ingress.write_text('working config')
            instance.record = {'ingress': str(ingress)}
            with patch.object(instance, 'console'), patch.object(instance, 'verify_data'), patch.object(instance, 'compose') as compose, patch.object(instance, 'running_health') as health:
                instance.ready({'controls': root})
                health.assert_called_once()
                self.assertFalse(any('reload' in call.args[1] for call in compose.call_args_list))

    def test_ingress_reload_survives_failure_and_restart_without_recreating_caddy(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root)
            ingress = Path(root) / 'Caddyfile'; ingress.write_text('previous config')
            controls = Path(root) / 'candidate'; controls.mkdir(); (controls / 'Caddyfile').write_text('candidate config')
            candidate = {'controls': str(controls)}
            instance.record = {'ingress': str(ingress)}
            instance.begin('upgrade', candidate=candidate)
            calls = []
            def compose(_release, args, **kwargs):
                calls.append(args)
                if 'reload' in args and sum('reload' in call for call in calls) == 1:
                    raise hosted.OperationError('synthetic reload failure')
            with patch.object(instance, 'console'), patch.object(instance, 'verify_data'), patch.object(instance, 'compose', side_effect=compose), patch.object(instance, 'running_health') as health:
                with self.assertRaises(hosted.OperationError): instance.ready(candidate)
                health.assert_not_called()
                self.assertEqual(ingress.read_text(), 'candidate config')
                # Reload durable state, not the in-memory attempt that performed the write.
                instance.pending = hosted.read_json(Path(root) / 'operation.json')
                self.assertEqual(instance.pending['ingressReload']['state'], 'pending')
                instance.ready(candidate)
                self.assertEqual(sum('reload' in call for call in calls), 2)
                self.assertEqual(instance.pending['ingressReload']['state'], 'applied')
                instance.ready(candidate)
                self.assertEqual(sum('reload' in call for call in calls), 2)
                self.assertFalse(any('--force-recreate' in call or 'restart' in call for call in calls))

    def test_invalid_ingress_never_overwrites_live_file(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root); instance.begin('upgrade')
            ingress = Path(root) / 'Caddyfile'; ingress.write_text('working config')
            controls = Path(root) / 'candidate'; controls.mkdir(); (controls / 'Caddyfile').write_text('invalid config')
            instance.record = {'ingress': str(ingress)}
            def compose(_release, args, **kwargs):
                if 'validate' in args: raise hosted.OperationError('invalid candidate')
            with patch.object(instance, 'console'), patch.object(instance, 'verify_data'), patch.object(instance, 'compose', side_effect=compose), patch.object(instance, 'running_health') as health:
                with self.assertRaises(hosted.OperationError): instance.ready({'controls': str(controls)})
                self.assertEqual(ingress.read_text(), 'working config'); health.assert_not_called()

    def test_stalled_previous_worker_is_stopped_and_confirmed_before_snapshot(self):
        for still_running in [False, True]:
            with self.subTest(still_running=still_running), tempfile.TemporaryDirectory() as root:
                instance = hosted.Hosted(root)
                def compose(_release, args, **kwargs):
                    if 'stop' in args: return Mock(stdout='')
                    return Mock(stdout='worker' if compose_mock.call_count == 1 or still_running else '')
                with patch.object(instance, 'compose', side_effect=compose) as compose_mock, patch.object(instance, 'fresh_worker', side_effect=hosted.WorkerHeartbeatTimeout('stale')):
                    if still_running:
                        with self.assertRaisesRegex(hosted.OperationError, 'still running'): instance.drain_work({})
                    else: instance.drain_work({})
                    self.assertEqual(compose_mock.call_args_list[1].args[1], ['stop', '--timeout', '30', 'worker'])

    def test_worker_identity_errors_do_not_trigger_stop_fallback(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root)
            with patch.object(instance, 'compose', return_value=Mock(stdout='worker')) as compose, patch.object(instance, 'fresh_worker', side_effect=hosted.OperationError('wrong image')):
                with self.assertRaisesRegex(hosted.OperationError, 'wrong image'): instance.drain_work({})
                compose.assert_called_once()

    def test_verified_backup_with_retention_warning_completes_deployment(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root); candidate = {'image': IMAGE, 'backupRun': 'new'}
            instance.begin('upgrade', backupStartedAt='2026-10-29T10:00:00.000Z')
            latest = {'completedAt': '2026-10-29T11:00:00.000Z', 'verifiedAt': 'now', 'kind': 'daily', 'runId': 'new', 'imageId': IMAGE}
            status = {'backupAttempt': {'startedAt': latest['completedAt'], 'runId': 'new', 'state': 'succeeded', 'retention': 'failed'}, 'lastBackup': latest}
            with patch.object(instance, 'compose', return_value=Mock(stdout='container')), patch.object(instance, 'run', return_value=Mock(stdout=IMAGE)), patch.object(instance, 'backup_status', return_value=status):
                instance.await_backup(candidate)
                self.assertEqual(instance.pending['verifiedBackup'], latest)

    def test_lock_reloads_completed_operation_instead_of_using_stale_state(self):
        with tempfile.TemporaryDirectory() as root:
            first, later = hosted.Hosted(root), hosted.Hosted(root)
            with first.lock(): first.begin('upgrade')
            with later.lock():
                self.assertEqual(later.pending['id'], first.pending['id'])
                with self.assertRaises(hosted.OperationError): later.begin('upgrade')

    def test_each_failed_attempt_and_success_has_durable_timing(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root); instance.begin('upgrade')
            with self.assertRaises(RuntimeError): instance.step('migrate', Mock(side_effect=RuntimeError()))
            resumed = hosted.Hosted(root); resumed.step('migrate', lambda: None)
            attempts = resumed.pending['attempts']
            self.assertEqual([item['state'] for item in attempts], ['failed', 'succeeded'])
            self.assertTrue(all(item['seconds'] >= 0 and item['finishedAt'] >= item['startedAt'] for item in attempts))

    def test_uninterrupted_backup_does_not_authenticate_twice(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root); instance.record = {'active': {'image': IMAGE}}
            with patch.object(instance, 'verify_storage'), patch.object(instance, 'verify_archive') as authenticate, patch.object(instance, 'console', return_value='{"file":"fixture.fgr","verified":true}'):
                self.assertTrue(instance.backup()['verified']); authenticate.assert_not_called()

    def test_resume_after_reopening_retries_only_backup(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root); candidate = {'image': IMAGE}
            instance.record = {'active': candidate}; instance.begin('upgrade', candidate=candidate)
            instance.pending['completed'] = ['reopen-application']
            with patch.object(instance, 'docker_ready'), patch.object(instance, 'reconcile_commands'), patch.object(instance, 'verify_deployed') as verify, patch.object(instance, 'start_backups') as start, patch.object(instance, 'await_backup') as wait, patch.object(instance, 'ready') as ready, patch.object(instance, 'console') as console:
                instance.resume()
                start.assert_called_once_with(candidate); wait.assert_called_once_with(candidate)
                verify.assert_called_once_with(candidate)
                ready.assert_not_called(); console.assert_not_called(); self.assertIsNone(instance.pending)

    def test_backup_attempt_from_another_release_does_not_satisfy_readiness(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root); candidate = {'image': IMAGE, 'backupRun': 'new'}
            instance.begin('upgrade', backupStartedAt='2026-10-29T10:00:00.000Z')
            stale = {'backupAttempt': {'startedAt': '2026-10-29T11:00:00.000Z', 'runId': 'old', 'state': 'succeeded'}, 'lastBackup': {'completedAt': '2026-10-29T11:00:00.000Z', 'verifiedAt': 'now', 'kind': 'daily'}}
            failed = {'backupAttempt': {'startedAt': '2026-10-29T11:00:00.000Z', 'runId': 'new', 'state': 'failed'}}
            with patch.object(instance, 'compose', return_value=Mock(stdout='container')), patch.object(instance, 'run', return_value=Mock(stdout=IMAGE)), patch.object(instance, 'backup_status', side_effect=[stale, failed]) as status, patch.object(hosted.time, 'sleep'):
                with self.assertRaisesRegex(hosted.OperationError, 'Application deployed, backup failed'): instance.await_backup(candidate)
                self.assertEqual(status.call_count, 2)

    def test_worker_must_be_candidate_and_report_after_start(self):
        with tempfile.TemporaryDirectory() as root:
            instance = hosted.Hosted(root)
            with patch.object(instance, 'compose', return_value=Mock(stdout='worker')), patch.object(instance, 'run', return_value=Mock(stdout=IMAGE)), patch.object(instance, 'backup_status', side_effect=[{'worker': {'lastSeen': '2026-01-01', 'state': 'healthy'}}, {'worker': {'lastSeen': '2026-10-30', 'state': 'maintenance'}}]) as status, patch.object(hosted.time, 'sleep'):
                instance.fresh_worker({'image': IMAGE}, '2026-10-29'); self.assertEqual(status.call_count, 2)

    def test_upgrade_preflight_rechecks_preparation_but_never_blocks_maintenance_resume(self):
        prepared = ['prepare-image', 'validate-upgrade-source', 'prepare-rehearsal-backup', 'rehearse-candidate']
        cases = [
            ([], False, True),
            (['verify-current-https'], False, True),
            (['verify-current-https'], True, False),  # Interrupted inside maintenance.
            (['enable-maintenance'], False, False),  # Older checkpoint without the new probe.
            (['enable-maintenance', 'drain-active-work', 'verify-pre-upgrade-backup', 'stop-application'], False, False),
            (['enable-maintenance', 'drain-active-work', 'verify-pre-upgrade-backup', 'stop-application', 'apply-migrations'], False, False),
        ]
        for completed, started, check_current in cases:
            with self.subTest(completed=completed, started=started), tempfile.TemporaryDirectory() as root, ExitStack() as stack:
                instance = hosted.Hosted(root)
                previous, candidate = {'image': 'old'}, {'image': IMAGE}
                instance.record = {'active': previous, 'backupDirectory': root}
                instance.begin('upgrade', previous=previous, candidate=candidate,
                               preparationBackup={'file': 'preparation.fgr'}, backup={'file': 'final.fgr'})
                instance.pending['completed'] = prepared + completed
                if started: instance.pending['maintenanceStartedAt'] = hosted.timestamp()
                instance.checkpoint()
                instance.pending = hosted.read_json(Path(root) / 'operation.json')
                for method in ['docker_ready', 'reconcile_commands', 'verify_storage', 'maintenance',
                               'drain_work', 'compose', 'verify_archive', 'console']:
                    stack.enter_context(patch.object(instance, method))
                stack.enter_context(patch.object(instance, 'backup', return_value={'file': 'final.fgr'}))
                public = stack.enter_context(patch.object(instance, 'public_health', side_effect=hosted.OperationError('current app unavailable')))
                ready = stack.enter_context(patch.object(instance, 'ready', side_effect=RuntimeError('reached candidate readiness')))
                if check_current:
                    with self.assertRaisesRegex(hosted.OperationError, 'current app unavailable'): instance.resume()
                    public.assert_called_once_with(previous)
                    instance.maintenance.assert_not_called(); instance.compose.assert_not_called(); ready.assert_not_called()
                    self.assertNotIn('verify-current-https', instance.pending['completed'])
                else:
                    with self.assertRaisesRegex(RuntimeError, 'reached candidate readiness'): instance.resume()
                    public.assert_not_called(); ready.assert_called_once_with(candidate)

    def test_interruptions_at_deployment_boundaries_keep_final_snapshot_and_do_not_repeat_sql(self):
        for boundary in ['verify-pre-upgrade-backup', 'apply-migrations', 'verify-https-and-services', 'select-active-release', 'reopen-application', 'start-scheduled-backups']:
            with self.subTest(boundary=boundary), tempfile.TemporaryDirectory() as root, ExitStack() as stack:
                instance = hosted.Hosted(root)
                previous, candidate = {'image': 'old'}, {'image': IMAGE}
                instance.record = {'active': previous, 'backupDirectory': root, 'domain': 'synthetic.invalid'}
                instance.begin('upgrade', previous=previous, candidate=candidate)
                state = {'revision': 1, 'migrations': 0, 'maintenance': False, 'backups': []}
                def backup(_):
                    value = {'file': 'snapshot-' + str(state['revision']) + '.fgr', 'verified': True}
                    state['backups'].append(value); return value
                def console(_release, _service, script, *args, **kwargs):
                    if script == 'scripts/migrate.ts': state['migrations'] = 1  # Existing checksummed journal.
                def maintenance(_release, enabled): state['maintenance'] = enabled
                for method in ['docker_ready', 'reconcile_commands', 'verify_storage', 'prepare_candidate', 'validate_upgrade', 'public_health', 'drain_work', 'compose', 'verify_archive', 'ready', 'verify_deployed', 'start_backups', 'await_backup']:
                    stack.enter_context(patch.object(instance, method))
                stack.enter_context(patch.object(instance, 'backup', side_effect=backup))
                stack.enter_context(patch.object(instance, 'console', side_effect=console))
                stack.enter_context(patch.object(instance, 'maintenance', side_effect=maintenance))
                stack.enter_context(patch.object(instance, 'rehearsal', side_effect=lambda *args: state.update(revision=2)))
                original = instance.step; interrupted = False
                def step(name, action):
                    def run():
                        nonlocal interrupted
                        action()
                        if name == boundary and not interrupted:
                            interrupted = True; raise RuntimeError('Interrupted after side effect, before completion checkpoint')
                    original(name, run)
                instance.step = step
                with self.assertRaises(RuntimeError): instance.resume()
                self.assertEqual(instance.pending['preparationBackup']['file'], 'snapshot-1.fgr')
                self.assertEqual(instance.pending['backup']['file'], 'snapshot-2.fgr')
                self.assertTrue(state['maintenance'] or boundary in ['reopen-application', 'start-scheduled-backups'])
                # Simulate a new controller reading the durable record, retaining only fake services.
                instance.pending = hosted.read_json(Path(root) / 'operation.json')
                instance.resume()
                self.assertEqual(state['migrations'], 1); self.assertFalse(state['maintenance'])
                self.assertEqual(instance.record['active']['image'], IMAGE)
                self.assertIsNone(instance.pending)

    def test_cleanup_refuses_unlabelled_resources(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(sys.modules, {'hosted': hosted}):
            instance = hosted.Hosted(root)
            with patch.object(instance, 'run', side_effect=[Mock(stdout='unrelated'), Mock(stdout='[{"Config":{"Labels":{}}}]')]) as run:
                with self.assertRaisesRegex(hosted.OperationError, 'label mismatch'): rehearsal.cleanup(instance, 'a' * 32)
                self.assertEqual(run.call_count, 2)

    def test_cleanup_rejects_directory_escape_before_docker(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(sys.modules, {'hosted': hosted}):
            instance = hosted.Hosted(root)
            with patch.object(instance, 'run') as run:
                with self.assertRaises(hosted.OperationError): rehearsal.cleanup(instance, '../../owner')
                run.assert_not_called()

    def test_restore_access_check_uses_restricted_operator_user_and_fails_fast(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(sys.modules, {'hosted': hosted}):
            instance = hosted.Hosted(root)
            calls = []
            def run(args, **kwargs):
                calls.append((args, kwargs))
                return subprocess.CompletedProcess(
                    args,
                    1,
                    '',
                    "Error: EACCES: permission denied, open '/app/package.json'\nsecret-token=should-not-leak\nNode.js v22.22.0\n",
                )
            with patch.object(instance, 'run', side_effect=run):
                with self.assertRaises(hosted.OperationError) as caught:
                    rehearsal.check_restore_access(instance, IMAGE)
            self.assertIn('EACCES on /app/package.json', str(caught.exception))
            self.assertNotIn('secret-token', str(caught.exception))
            self.assertEqual(len(calls), 1)
            args, kwargs = calls[0]
            self.assertEqual(args[:5], ['docker', 'run', '--rm', '--network', 'none'])
            self.assertIn('--cap-drop', args); self.assertIn('ALL', args)
            self.assertIn('no-new-privileges:true', args)
            self.assertIn(f'{rehearsal.os.getuid()}:{rehearsal.os.getgid()}', args)
            self.assertIn('/app/package.json', args[-1])
            self.assertIn('/app/.athlete-panel-release.json', args[-1])
            self.assertIn('./scripts/restore.ts', args[-1])
            self.assertFalse(kwargs['check'])

    def test_restore_access_check_reports_marker_and_converts_timeout_to_operation_error(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(sys.modules, {'hosted': hosted}):
            instance = hosted.Hosted(root)
            marker_result = subprocess.CompletedProcess(
                ['docker'], 1, '', 'RESTORE_ACCESS_ERROR:./scripts/restore.ts:ERR_MODULE_NOT_FOUND\n'
            )
            with patch.object(instance, 'run', return_value=marker_result):
                with self.assertRaisesRegex(hosted.OperationError, r'ERR_MODULE_NOT_FOUND on \./scripts/restore\.ts'):
                    rehearsal.check_restore_access(instance, IMAGE)
            with patch.object(instance, 'run', side_effect=subprocess.TimeoutExpired(['docker'], 60)):
                with self.assertRaisesRegex(hosted.OperationError, 'timed out after 60s'):
                    rehearsal.check_restore_access(instance, IMAGE)

    def test_rehearse_runs_restore_access_check_before_pulling_or_starting_database(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(sys.modules, {'hosted': hosted}):
            instance = hosted.Hosted(root)
            instance.record = {'backupDirectory': root}
            instance.begin('restore-test', previous={'image': IMAGE})
            archive = Path(root) / 'backup.fgr'; archive.write_text('synthetic')
            key = Path(root) / 'key'; key.write_text('synthetic')
            with patch.object(instance, 'configuration', return_value={'ENCRYPTION_KEY': 'k'}), \
                 patch.object(instance, 'backup_key', return_value=key), \
                 patch.object(rehearsal, 'check_restore_access', side_effect=hosted.OperationError('unreadable metadata')) as check_access, \
                 patch.object(rehearsal, 'cleanup') as cleanup, \
                 patch.object(instance, 'run') as run:
                with self.assertRaisesRegex(hosted.OperationError, 'unreadable metadata'):
                    rehearsal.rehearse(instance, archive, candidate={'image': IMAGE})
            check_access.assert_called_once_with(instance, IMAGE)
            run.assert_not_called()
            cleanup.assert_called_once()


IDENTITY = {'format': 1, 'os': 'linux', 'architecture': 'amd64', 'variant': '', 'configDigest': IMAGE}


class ExactImage(unittest.TestCase):
    def test_publication_diagnostics_identify_operation_without_remote_secrets(self):
        for command in [['docker', 'push', 'private-registry/token'], ['gh', 'release', 'upload', 'v1.0.0', 'secret-path']]:
            with self.subTest(command=command), patch.object(ci.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, command, stderr='permission denied https://private.invalid/secret-token password=private-value')):
                with self.assertRaises(ValueError) as result: ci.run(command)
                message = str(result.exception)
                self.assertIn(' '.join(command[:2]), message)
                self.assertIn('exit 1', message); self.assertIn('Access denied', message)
                for secret in ['private', 'secret-token', 'password=', 'https://']: self.assertNotIn(secret, message)
        self.assertIn('Network request failed', ci.command_diagnostic(['docker', 'push'], 'connection timed out', 1))
        self.assertIn('Unclassified failure', ci.command_diagnostic(['gh', 'release', 'upload'], 'sensitive unknown diagnostic', 1))

    def candidate(self, root, version='1.0.0'):
        directory = Path(root); (directory / 'image.tar').write_bytes(b'synthetic image')
        record = {'format': 1, 'commit': COMMIT, 'imageId': IMAGE, 'sha256': ci.checksum(directory / 'image.tar'), 'metadata': {'commit': COMMIT, 'version': version, 'sourceDigest': 'c' * 64}}
        (directory / 'candidate.json').write_text(json.dumps(record)); return directory, record

    def test_corrupt_archive_fails_before_docker_load(self):
        with tempfile.TemporaryDirectory() as root:
            directory, _ = self.candidate(root); (directory / 'image.tar').write_bytes(b'corrupt')
            with patch.object(ci, 'run') as run:
                with self.assertRaisesRegex(ValueError, 'checksum'): ci.verify_image(directory, COMMIT)
                run.assert_not_called()

    def test_loaded_image_must_match_identity_platform_and_commit(self):
        with tempfile.TemporaryDirectory() as root:
            directory, record = self.candidate(root)
            info = {'Id': IMAGE, 'Os': 'linux', 'Architecture': 'amd64'}
            with patch.object(ci, 'run'), patch.object(ci, 'inspect', return_value=info), patch.object(ci, 'read_metadata', return_value=record['metadata']), patch.object(ci.image_identity, 'identify', return_value=IDENTITY) as identify:
                self.assertEqual(ci.verify_image(directory, COMMIT), record)
                for field, wrong in [('Architecture', 'arm64')]:
                    with patch.object(ci, 'inspect', return_value={**info, field: wrong}):
                        with self.assertRaises(ValueError): ci.verify_image(directory, COMMIT)
                identify.return_value = {**IDENTITY, 'configDigest': 'sha256:' + 'e' * 64}
                with self.assertRaises(ValueError): ci.verify_image(directory, COMMIT)
                with self.assertRaises(ValueError): ci.verify_image(directory, 'c' * 40)

    def test_portable_publication_requires_matching_identity_and_both_adoption_modes(self):
        with tempfile.TemporaryDirectory() as root:
            directory, record = self.candidate(root)
            record.update(format=2, identity=IDENTITY)
            for kind in ci.REHEARSAL_KINDS:
                (directory / (kind + '.json')).write_text(json.dumps({'commit': COMMIT, 'imageId': 'different-local-engine-id',
                    'identity': IDENTITY, 'result': 'succeeded', 'adoption': [{'ingress': 'caddy', 'result': 'succeeded'}]}))
            with patch.object(ci, 'verify_image', return_value=record), patch.object(ci, 'verify_release_tag', return_value=False), patch.object(ci, 'existing_release') as release:
                with self.assertRaisesRegex(ValueError, 'adoption/upgrade/recovery'): ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', 'v1.0.0', directory)
                release.assert_not_called()
                path = directory / 'release.json'; value = json.loads(path.read_text())
                value['identity'] = {**IDENTITY, 'configDigest': 'sha256:' + 'e' * 64}; path.write_text(json.dumps(value))
                with self.assertRaisesRegex(ValueError, 'configDigest'): ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', 'v1.0.0', directory)
                release.assert_not_called()

    def test_portable_publication_accepts_caddy_and_external_adoption_from_separate_rehearsals(self):
        with tempfile.TemporaryDirectory() as root:
            directory, record = self.candidate(root)
            record.update(format=2, identity=IDENTITY)
            adoption = {'adoption-caddy': [{'ingress': 'caddy', 'result': 'succeeded'}], 'adoption-external': [{'ingress': 'external', 'result': 'succeeded'}]}
            for kind in ci.REHEARSAL_KINDS:
                (directory / (kind + '.json')).write_text(json.dumps({'commit': COMMIT, 'imageId': 'different-local-engine-id',
                    'identity': IDENTITY, 'result': 'succeeded', 'adoption': adoption.get(kind, [])}))
            with patch.object(ci, 'verify_image', return_value=record), patch.object(ci, 'verify_release_tag', return_value=False), patch.object(ci, 'existing_release', side_effect=RuntimeError('reached release lookup')):
                with self.assertRaisesRegex(RuntimeError, 'reached release lookup'): ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', 'v1.0.0', directory)

    def test_portable_publication_refuses_adoption_evidence_recorded_under_another_rehearsal(self):
        with tempfile.TemporaryDirectory() as root:
            directory, record = self.candidate(root)
            record.update(format=2, identity=IDENTITY)
            adoption = {'hosted': [{'ingress': 'external', 'result': 'succeeded'}], 'adoption-caddy': [{'ingress': 'caddy', 'result': 'succeeded'}],
                        'adoption-external': [{'ingress': 'caddy', 'result': 'succeeded'}]}
            for kind in ci.REHEARSAL_KINDS:
                (directory / (kind + '.json')).write_text(json.dumps({'commit': COMMIT, 'imageId': 'different-local-engine-id',
                    'identity': IDENTITY, 'result': 'succeeded', 'adoption': adoption.get(kind, [])}))
            with patch.object(ci, 'verify_image', return_value=record), patch.object(ci, 'verify_release_tag', return_value=False), patch.object(ci, 'existing_release') as release:
                with self.assertRaisesRegex(ValueError, 'adoption/upgrade/recovery'): ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', 'v1.0.0', directory)
                release.assert_not_called()

    def rehearse_with_report(self, kind, report):
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / (kind + '.json')
            def rehearsal(command):
                Path(command[command.index('--report') + 1]).write_text(json.dumps(report))
                return subprocess.CompletedProcess(command, 0)
            with patch.object(ci.subprocess, 'run', side_effect=rehearsal) as run, patch.object(ci, 'inspect', return_value={'Id': IMAGE}), patch.object(ci.image_identity, 'identify', return_value=IDENTITY):
                ci.rehearse(kind, COMMIT, output)
            return run, json.loads(output.read_text())

    def test_adoption_rehearsal_passes_its_ingress_and_reports_under_adoption(self):
        for ingress in ['caddy', 'external']:
            with self.subTest(ingress=ingress):
                report = [{'ingress': ingress, 'result': 'succeeded'}]
                run, evidence = self.rehearse_with_report('adoption-' + ingress, report)
                command = run.call_args.args[0]
                self.assertEqual(command[1], 'scripts/rehearse-adoption.py')
                self.assertEqual(command[command.index('--ingress') + 1], ingress)
                self.assertEqual(evidence['adoption'], report)
                self.assertEqual(evidence['operations'], [])

    def test_hosted_rehearsals_run_only_the_hosted_script(self):
        for kind, registry in [('hosted', False), ('hosted-registry', True)]:
            with self.subTest(kind=kind):
                run, evidence = self.rehearse_with_report(kind, [{'phase': 'install'}])
                run.assert_called_once()
                command = run.call_args.args[0]
                self.assertEqual(command[1], 'scripts/rehearse-hosted.py')
                self.assertEqual('--registry' in command, registry)
                self.assertEqual(evidence['operations'], [{'phase': 'install'}])
                self.assertEqual(evidence['adoption'], [])

    def test_registry_auth_failure_is_not_treated_as_missing_tag(self):
        with patch.object(ci.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, '', 'unauthorized: token not found')):
            with self.assertRaises(ValueError): ci.remote_image('ghcr.io/example/app:v1')

    def test_publication_refuses_replacing_existing_image_before_any_push(self):
        with tempfile.TemporaryDirectory() as root:
            directory, record = self.candidate(root)
            for kind in ci.REHEARSAL_KINDS:
                (directory / (kind + '.json')).write_text(json.dumps({'commit': COMMIT, 'imageId': IMAGE, 'result': 'succeeded'}))
            with patch.object(ci, 'verify_image', return_value=record), patch.object(ci, 'verify_release_tag', return_value=False), patch.object(ci, 'changelog_entry', return_value='- Synthetic change.'), patch.object(ci, 'run') as run, patch.object(ci, 'existing_release', return_value=None), patch.object(ci, 'remote_image', return_value={'Id': 'different', 'RepoDigests': ['ghcr.io/bidulelabs/athlete-panel@sha256:' + 'd' * 64]}), patch.object(ci, 'inspect', return_value={'Id': IMAGE}), patch.object(ci.image_identity, 'identify', return_value={**IDENTITY, 'configDigest': 'sha256:' + 'e' * 64}):
                with self.assertRaisesRegex(ValueError, 'cannot be linked'): ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', 'v1.0.0', directory)
                run.assert_not_called()

    def test_missing_changelog_stops_publication_before_registry_or_release_writes(self):
        with tempfile.TemporaryDirectory() as root:
            directory, record = self.candidate(root)
            for kind in ci.REHEARSAL_KINDS:
                (directory / (kind + '.json')).write_text(json.dumps({'commit': COMMIT, 'imageId': IMAGE, 'result': 'succeeded'}))
            with patch.object(ci, 'verify_image', return_value=record), patch.object(ci, 'verify_release_tag', return_value=False), patch.object(ci, 'existing_release', return_value=None), patch.object(ci, 'remote_image') as registry, patch.object(ci, 'run', return_value='## Unreleased\n\n- Other work.') as run:
                with self.assertRaisesRegex(ValueError, 'nonempty.*v1.0.0'):
                    ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', 'v1.0.0', directory)
                run.assert_called_once_with(['git', 'show', f'{COMMIT}:docs/changelog.md'], cwd=ci.ROOT)
                registry.assert_not_called()

    def test_rejected_release_tag_stops_before_remote_publication(self):
        with tempfile.TemporaryDirectory() as root:
            directory, record = self.candidate(root)
            with patch.object(ci, 'verify_image', return_value=record), patch.object(ci, 'verify_release_tag', side_effect=ValueError('Stable releases must reference main')) as tag, patch.object(ci, 'run') as run, patch.object(ci, 'existing_release') as release, patch.object(ci, 'remote_image') as registry:
                with self.assertRaisesRegex(ValueError, 'must reference main'):
                    ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', 'v1.0.0', directory)
                tag.assert_called_once_with('v1.0.0', COMMIT, '1.0.0')
                run.assert_not_called(); release.assert_not_called(); registry.assert_not_called()

    def test_gates_and_publication_permissions_preserve_existing_ci_contract(self):
        workflow = (ROOT / '.github/workflows/verify.yml').read_text()
        # A skipped upstream job must still reach each required release gate.
        for gate in ('verify', 'publication-security', 'container-installation'):
            self.assertIn(f'\n  {gate}:\n    if: always()', workflow)
        self.assertIn('github.event.pull_request.number || github.run_id', workflow)
        self.assertIn('cancel-in-progress: false', workflow)
        self.assertEqual(workflow.count('packages: write'), 1)
        self.assertEqual(workflow.count('contents: write'), 1)
        self.assertIn('needs: [verify, publication-security, container-installation, container-build]', workflow)
        self.assertIn('project: [desktop, mobile]', workflow)

    def test_agent_signing_reuses_the_original_draft_sequence_on_a_new_dispatch(self):
        def command(args, **kwargs):
            if args[:3] == ['gh', 'release', 'download']:
                (args[-1] / 'agent-manifest.json').write_text(json.dumps({'signed': {'sequence': 19}}))
            if args[:2] == ['docker', 'create']: return 'tested-container'
            if args[0] == 'node':
                self.assertEqual(args[-1], '19')
                self.assertNotIn('private-input', str(args))
                self.assertEqual(kwargs['input'], 'private-input')
                self.assertNotIn('GH_TOKEN', kwargs['env'])
                return 'd' * 64
        with tempfile.TemporaryDirectory() as root, patch.object(ci, 'run', side_effect=command), patch.dict(ci.os.environ, GITHUB_RUN_NUMBER='35'):
            draft = {'isDraft': True, 'assets': [{'name': 'agent-manifest.json'}]}
            self.assertEqual(ci.sign_agent(IMAGE, {}, Path(root), 'example/repo', 'v1.0.0', draft, 'private-input'), 'd' * 64)

    def test_publication_retry_preserves_original_assets_and_never_rebuilds(self):
        for version in ['1.0.0', '1.1.0-beta.1', '1.1.0-rc.1']:
            with self.subTest(version=version): self.publication_retry(version)

    def publication_retry(self, version):
        with (tempfile.TemporaryDirectory() as root, patch.dict(sys.modules, {'hosted': hosted}),
              patch.dict(ci.os.environ, GITHUB_OUTPUT=str(Path(root) / 'github-output'))):
            directory, record = self.candidate(root, version)
            prerelease = '-' in version
            output = Path(root) / 'github-output'
            expected_output = 'published_stable=' + str(not prerelease).lower()
            tag = 'v' + version
            for kind in ci.REHEARSAL_KINDS:
                (directory / (kind + '.json')).write_text(json.dumps({'commit': COMMIT, 'imageId': IMAGE, 'result': 'succeeded', 'seconds': 1}))
            digest = 'ghcr.io/bidulelabs/athlete-panel@sha256:' + 'd' * 64
            remote = {'Id': IMAGE, 'RepoDigests': [digest]}
            entry = '- Synthetic change.\n\n### Upgrade steps\n\n1. Finish any pending operation before switching controllers.'
            assets, commands, bodies = {}, [], []
            def run(args, **kwargs):
                commands.append([str(arg) for arg in args])
                if args == ['git', 'show', f'{COMMIT}:docs/changelog.md']:
                    return f'## Unreleased\n\nDo not publish.\n\n## {tag} (2026-11-04)\n\n{entry}\n\n## v0.9.0 (2026-10-01)\n\nPrevious version.'
                if args[:3] in [['gh', 'release', 'create'], ['gh', 'release', 'upload']]:
                    for arg in args:
                        if isinstance(arg, Path) and arg.name != 'notes.txt': assets[arg.name] = arg.read_bytes()
                if '--notes-file' in args:
                    notes = Path(args[args.index('--notes-file') + 1]).read_text()
                    bodies.append(notes)
                    self.assertEqual('separate instance' in notes, prerelease)
                    self.assertLess(notes.index(entry), notes.index('## Upgrade an existing managed server'))
                    self.assertLess(notes.index('scripts/hosted.py upgrade'), notes.index('## Fresh install'))
                    self.assertIn('scripts/hosted.py install --domain', notes)
                    self.assertIn(f'/blob/{tag}/docs/development.md#private-server-installation', notes)
                    self.assertNotIn('Do not publish.', notes)
                    self.assertNotIn('Previous version.', notes)
                if args[:3] == ['gh', 'release', 'download']:
                    name = args[args.index('--pattern') + 1]
                    (Path(args[args.index('--dir') + 1]) / name).write_bytes(assets[name])
                return ''
            def assert_classification(command):
                self.assertIn('--prerelease' if prerelease else '--prerelease=false', command)
                self.assertEqual('--latest=false' in command, prerelease)
                self.assertNotIn('--latest', command)
                self.assertNotIn('--latest=true', command)
            with patch.object(ci, 'verify_image', return_value=record), patch.object(ci, 'verify_release_tag', return_value=prerelease), patch.object(ci, 'run', side_effect=run), patch.object(ci, 'read_metadata', return_value=record['metadata']), patch.object(ci, 'inspect', return_value=remote), patch.object(ci, 'existing_release', return_value=None) as release, patch.object(ci, 'remote_image', side_effect=[None, None, remote]) as registry, patch.object(ci.image_identity, 'identify', return_value=IDENTITY):
                ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', tag, directory)
                self.assertEqual(output.read_text().splitlines(), [expected_output])
                self.assertEqual(len(assets), 4)
                self.assertEqual(len(bodies), 1)
                self.assertFalse(any(command[:2] == ['docker', 'build'] for command in commands))
                for operation in ['create', 'edit']:
                    assert_classification(next(command for command in commands if command[:3] == ['gh', 'release', operation]))
                commands.clear(); original = dict(assets)
                registry.side_effect = None; registry.return_value = remote
                # Resume an incomplete, incorrectly classified draft without replacing its assets.
                del assets['athlete-panel-deploy.tgz.sha256']
                release.return_value = {'isDraft': True, 'isPrerelease': not prerelease, 'assets': [{'name': name} for name in assets]}
                ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', tag, directory)
                self.assertEqual(assets, original)
                self.assertEqual(bodies, [bodies[0]] * 2)
                assert_classification(next(command for command in commands if command[:3] == ['gh', 'release', 'edit']))
                self.assertFalse(any(command[:2] == ['docker', 'push'] or command[:3] == ['gh', 'release', 'create'] for command in commands))
                commands.clear()
                release.return_value = {'isDraft': False, 'isPrerelease': prerelease, 'assets': [{'name': name} for name in assets]}
                # Fresh timing evidence must not overwrite the first successful report.
                for path in directory.glob('hosted*.json'):
                    report = json.loads(path.read_text()); report['seconds'] = 2; path.write_text(json.dumps(report))
                ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', tag, directory)
                self.assertEqual(output.read_text().splitlines(), [expected_output, expected_output, 'published_stable=false'])
                self.assertEqual(assets, original)
                self.assertFalse(any(command[:2] == ['docker', 'push'] or command[:3] in [['gh', 'release', 'upload'], ['gh', 'release', 'edit']] for command in commands))
                commands.clear(); registry.reset_mock()
                release.return_value['isPrerelease'] = not prerelease
                with self.assertRaisesRegex(ValueError, 'classification differs'):
                    ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', tag, directory)
                registry.assert_not_called(); self.assertEqual(commands, [])
                release.return_value['isPrerelease'] = prerelease
                assets['athlete-panel-deploy.tgz'] = b'conflicting publication'
                with self.assertRaisesRegex(ValueError, 'asset differs'):
                    ci.publish(directory, COMMIT, 'bidulelabs/athlete-panel', tag, directory)


if __name__ == '__main__': unittest.main()
