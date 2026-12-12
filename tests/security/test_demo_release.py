import importlib.util
import io
import pathlib
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('demo', pathlib.Path(__file__).parents[2] / 'scripts/demo-release.py')
demo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(demo)


class DemoRevision(unittest.TestCase):
    def test_reset_uses_the_serving_commit_even_when_main_moves(self):
        with patch.object(demo, 'live_release', return_value=('v1.0.0', 'a' * 40)), \
             patch.object(demo, 'published_commit', return_value='a' * 40) as lookup:
            self.assertEqual(demo.resolve(False, 'main'), ('v1.0.0', 'a' * 40))
            lookup.assert_called_once_with('v1.0.0', stable_only=False)

    def test_unknown_or_mismatched_deployment_stops_reset(self):
        with patch.object(demo, 'live_release', side_effect=ValueError), \
             patch.object(demo, 'published_commit') as lookup, self.assertRaises(ValueError):
            demo.resolve(False, '')
        lookup.assert_not_called()
        with patch.object(demo, 'live_release', return_value=('v1.0.0', 'a' * 40)), \
             patch.object(demo, 'published_commit', return_value='b' * 40), self.assertRaises(ValueError):
            demo.resolve(False, '')

    def test_manual_redeploy_rejects_branch_or_draft(self):
        with self.assertRaises(ValueError):
            demo.resolve(True, 'main', manual=True)
        with patch.object(demo.subprocess, 'check_output', return_value=b'{"tagName":"v1.0.0","isDraft":true}'), self.assertRaises(ValueError):
            demo.resolve(True, 'v1.0.0', manual=True)

    def test_automatic_redeploy_requires_stable_tag_and_github_classification(self):
        for tag, prerelease in [('v1.0.0', True), ('v1.0.0-beta.1', True),
                                ('v1.0.0-rc.1', True), ('v1.0.0-rc.1', False)]:
            release = {'tagName': tag, 'isDraft': False, 'isPrerelease': prerelease}
            with self.subTest(tag=tag, prerelease=prerelease), patch.object(
                    demo.subprocess, 'check_output', return_value=demo.json.dumps(release)) as lookup:
                with self.assertRaisesRegex(ValueError, 'stable release'):
                    demo.resolve(True, tag)
                self.assertEqual(lookup.call_count, 1)

    def test_stable_auto_deploy_manual_prerelease_and_its_nightly_reset(self):
        commit = 'a' * 40
        for tag, redeploy, manual in [('v1.0.0', True, False), ('v1.0.0-beta.1', True, True),
                                      ('v1.0.0-beta.1', False, False)]:
            release = {'tagName': tag, 'isDraft': False, 'isPrerelease': '-' in tag}
            with self.subTest(tag=tag, redeploy=redeploy), patch.object(
                    demo.subprocess, 'check_output', side_effect=[demo.json.dumps(release), commit]), \
                    patch.object(demo, 'live_release', return_value=(tag, commit)):
                self.assertEqual(demo.resolve(redeploy, tag if redeploy else '', manual=manual), (tag, commit))

    def test_reads_alias_then_checks_the_bound_deployment(self):
        alias = {'alias': demo.DOMAIN, 'projectId': 'project', 'deploymentId': 'dpl_123'}
        build = {'id': 'dpl_123', 'projectId': 'project', 'target': 'production', 'readyState': 'READY',
                 'meta': {'athletePanelCommit': 'c' * 40, 'athletePanelRelease': 'v1.0.0'}}
        with patch.dict(demo.os.environ, {'VERCEL_PROJECT_ID': 'project'}):
            with patch.object(demo, 'vercel', side_effect=[alias, build]) as get:
                self.assertEqual(demo.live_release(), ('v1.0.0', 'c' * 40))
                self.assertEqual([call.args[0] for call in get.call_args_list],
                                 [f'v4/aliases/{demo.DOMAIN}', 'v13/deployments/dpl_123'])
            for changed in [{'projectId': 'other'}, {'meta': {}}, {'readyState': 'BUILDING'}]:
                with patch.object(demo, 'vercel', side_effect=[alias, build | changed]), self.assertRaises(ValueError):
                    demo.live_release()

    def test_reset_stops_after_the_alias_lookup_if_the_domain_is_unassigned(self):
        missing = demo.HTTPError('', 404, 'Not Found', {}, None)
        with patch.dict(demo.os.environ, {'VERCEL_PROJECT_ID': 'project'}), \
                patch.object(demo, 'vercel', side_effect=missing) as api, patch.object(demo, 'published_commit') as tag:
            with self.assertRaisesRegex(ValueError, 'Public domain has no assigned deployment'):
                demo.resolve(False, '')
            api.assert_called_once_with(f'v4/aliases/{demo.DOMAIN}', timeout=20)
            tag.assert_not_called()

    def test_only_a_successful_ready_staged_production_build_can_precede_reset(self):
        environment = {'VERCEL_TOKEN': 'synthetic', 'VERCEL_ORG_ID': 'team', 'VERCEL_PROJECT_ID': 'project'}
        ready = {'id': 'dpl_123', 'target': 'production', 'readyState': 'READY'}
        with patch.dict(demo.os.environ, environment), patch.object(demo.subprocess, 'run') as command:
            command.return_value.returncode = 1
            with self.assertRaisesRegex(ValueError, 'Staging .* failed'):
                demo.stage('v1.0.0', 'a' * 40)
            self.assertIn('--skip-domain', command.call_args.args[0])
            args = command.call_args.args[0]
            self.assertEqual(args[args.index('--build-env') + 1], 'ATHLETE_PANEL_COMMIT=' + 'a' * 40)
            command.return_value.returncode = 0
            for state in ['BUILDING', 'ERROR', 'CANCELED']:
                command.return_value.stdout = demo.json.dumps({'deployment': ready | {'readyState': state}})
                with self.assertRaises(ValueError):
                    demo.stage('v1.0.0', 'a' * 40)
            for payload in [ready, {'status': 'ok', 'deployment': ready}]:
                command.return_value.stdout = demo.json.dumps(payload)
                self.assertEqual(demo.stage('v1.0.0', 'a' * 40), 'dpl_123')

    def test_promotes_the_staged_id_with_team_credentials_and_waits_for_the_domain(self):
        project = 'prj_demo'
        environment = {'VERCEL_TOKEN': 'synthetic', 'VERCEL_ORG_ID': 'team_demo', 'VERCEL_PROJECT_ID': project}
        alias = {'alias': demo.DOMAIN, 'projectId': project, 'deploymentId': 'dpl_old'}
        for status in (201, 202):
            accepted = io.BytesIO()
            accepted.status = status
            missing = demo.HTTPError('', 404, 'Not Found', {}, None)
            responses = [missing, accepted, io.BytesIO(demo.json.dumps(alias).encode()),
                         io.BytesIO(demo.json.dumps(alias | {'deploymentId': 'dpl_new'}).encode())]
            with self.subTest(status=status), patch.dict(demo.os.environ, environment), \
                    patch.object(demo, 'urlopen', side_effect=responses) as http, patch.object(demo.time, 'sleep') as sleep:
                demo.promote('dpl_new')
                requests = [item.args[0] for item in http.call_args_list]
                self.assertEqual([r.get_method() for r in requests], ['GET', 'POST', 'GET', 'GET'])
                base = 'https://api.vercel.com/'
                alias_url = f'{base}v4/aliases/{demo.DOMAIN}?teamId=team_demo'
                promote_url = f'{base}v10/projects/{project}/promote/dpl_new?teamId=team_demo'
                self.assertEqual([r.full_url for r in requests], [alias_url, promote_url, alias_url, alias_url])
                self.assertEqual(requests[1].get_header('Authorization'), 'Bearer synthetic')
                self.assertEqual(requests[1].data, b'{}')
                sleep.assert_called_once_with(5)

    def test_repeat_promotion_of_the_live_build_only_reads_the_alias(self):
        alias = {'alias': demo.DOMAIN, 'projectId': 'project', 'deploymentId': 'dpl_new'}
        with patch.dict(demo.os.environ, {'VERCEL_PROJECT_ID': 'project'}), \
                patch.object(demo, 'vercel', return_value=alias) as api:
            demo.promote('dpl_new')
            api.assert_called_once_with(f'v4/aliases/{demo.DOMAIN}', timeout=20)

    def test_promotion_rejects_an_unexpected_http_200_before_polling(self):
        response = io.BytesIO()
        response.status = 200
        environment = {'VERCEL_TOKEN': 'synthetic', 'VERCEL_ORG_ID': 'team', 'VERCEL_PROJECT_ID': 'project'}
        with patch.dict(demo.os.environ, environment), patch.object(demo, 'urlopen', return_value=response) as http, \
                patch.object(demo, 'serving_deployment_id', return_value='dpl_old'), \
                patch.object(demo, 'wait_for_promotion') as poll:
            with self.assertRaisesRegex(ValueError, 'Unexpected promotion response: HTTP 200'):
                demo.promote('dpl_new')
            self.assertEqual(http.call_count, 1)
            self.assertEqual(http.call_args.args[0].get_method(), 'POST')
            poll.assert_not_called()

    def test_empty_or_malformed_stage_output_stops_before_contacting_vercel(self):
        with patch.object(demo, 'vercel') as api:
            for deployment_id in ('', 'new', 'dpl_'):
                with self.subTest(deployment_id=deployment_id), self.assertRaisesRegex(ValueError, 'staged deployment ID'):
                    demo.promote(deployment_id)
            api.assert_not_called()

    def test_temporary_alias_read_failures_recover_without_repeating_the_promotion(self):
        unavailable = demo.HTTPError('', 503, 'Unavailable', {}, None)
        reads = ['dpl_old', unavailable, demo.URLError('connection refused'), TimeoutError(), 'dpl_new']
        with patch.dict(demo.os.environ, {'VERCEL_PROJECT_ID': 'project'}), patch.object(demo, 'vercel') as api, \
                patch.object(demo, 'serving_deployment_id', side_effect=reads), patch.object(demo.time, 'sleep') as sleep:
            demo.promote('dpl_new')
            self.assertEqual(sleep.call_count, 3)
            api.assert_called_once_with('v10/projects/project/promote/dpl_new', method='POST')

    def test_temporary_alias_failure_with_one_second_remaining_exhausts_the_deadline(self):
        unavailable = demo.HTTPError('', 502, 'Bad Gateway', {}, None)
        with patch.object(demo.time, 'monotonic', side_effect=[0, 119, 119, 120]), \
                patch.object(demo, 'serving_deployment_id', side_effect=unavailable) as alias, \
                patch.object(demo.time, 'sleep') as sleep, self.assertRaisesRegex(ValueError, 'Could not confirm') as failure:
            demo.wait_for_promotion('dpl_new')
        alias.assert_called_once_with(timeout=1)
        sleep.assert_called_once_with(1)
        self.assertIs(failure.exception.__cause__, unavailable)

    def test_polling_fails_immediately_on_denied_access_or_a_wrong_project(self):
        denied = demo.HTTPError('', 403, 'Forbidden', {}, None)
        wrong_project = {'alias': demo.DOMAIN, 'projectId': 'other', 'deploymentId': 'dpl_new'}
        for reply, error_type in [(denied, demo.HTTPError), (wrong_project, ValueError)]:
            with self.subTest(reply=reply), patch.dict(demo.os.environ, {'VERCEL_PROJECT_ID': 'project'}), \
                    patch.object(demo, 'vercel', side_effect=[reply]) as api, patch.object(demo.time, 'sleep') as sleep:
                with self.assertRaises(error_type):
                    demo.wait_for_promotion('dpl_new')
                self.assertEqual(api.call_count, 1)
                sleep.assert_not_called()

    def test_promotion_fails_when_the_domain_stays_on_the_old_build_or_permission_is_denied(self):
        alias = {'alias': demo.DOMAIN, 'projectId': 'project', 'deploymentId': 'dpl_old'}
        with patch.dict(demo.os.environ, {'VERCEL_PROJECT_ID': 'project'}):
            with patch.object(demo, 'vercel', side_effect=[alias, None, alias]), \
                    patch.object(demo.time, 'monotonic', side_effect=[0, 0, 120, 120]), self.assertRaisesRegex(ValueError, 'Could not confirm'):
                demo.promote('dpl_new')
            denied = demo.HTTPError('', 403, 'Forbidden', {}, None)
            with patch.object(demo, 'vercel', side_effect=[alias, denied]), self.assertRaises(demo.HTTPError):
                demo.promote('dpl_new')
            with patch.object(demo, 'vercel', return_value=alias | {'projectId': 'other'}) as api, \
                    self.assertRaisesRegex(ValueError, 'configured project'):
                demo.promote('dpl_new')
            self.assertEqual(api.call_count, 1)
