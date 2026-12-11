"""Resolve a published release or the deployment actually serving the demo domain."""
import json
import os
from http.client import IncompleteRead
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

DOMAIN = 'athlete-panel.bidulelabs.com'


def vercel(path, *, method='GET', timeout=20):
    query = urlencode({'teamId': os.environ['VERCEL_ORG_ID']})
    request = Request(f'https://api.vercel.com/{path}?{query}', method=method,
                      headers={'Authorization': 'Bearer ' + os.environ['VERCEL_TOKEN']})
    if method == 'POST':
        request.add_header('Content-Type', 'application/json')
        request.data = b'{}'
    with urlopen(request, timeout=timeout) as response:
        if method == 'POST':
            if response.status not in (201, 202):
                raise ValueError(f'Unexpected promotion response: HTTP {response.status}.')
            return
        return json.load(response)


def serving_deployment_id(*, timeout=20):
    project = os.environ['VERCEL_PROJECT_ID']
    try:
        alias = vercel(f'v4/aliases/{DOMAIN}', timeout=timeout)
    except HTTPError as error:
        if error.code == 404:
            return None
        raise
    deployment_id = alias.get('deploymentId') or ''
    if (alias.get('alias') != DOMAIN or alias.get('projectId') != project or alias.get('redirect')
            or not re.fullmatch('dpl_[A-Za-z0-9]+', deployment_id)):
        raise ValueError('Public domain does not identify a deployment of the configured project.')
    return deployment_id


def live_release():
    project = os.environ['VERCEL_PROJECT_ID']
    deployment_id = serving_deployment_id()
    if deployment_id is None:
        raise ValueError('Public domain has no assigned deployment.')
    deployment = vercel(f'v13/deployments/{deployment_id}')
    if (deployment.get('id') != deployment_id or deployment.get('projectId') != project
            or deployment.get('target') != 'production' or deployment.get('readyState') != 'READY'):
        raise ValueError('Expected the current ready production deployment.')
    metadata = deployment.get('meta') or {}
    commit = metadata.get('athletePanelCommit', '')
    if not re.fullmatch('[a-f0-9]{40}', commit):
        raise ValueError('Live deployment has no verified source commit.')
    return metadata.get('athletePanelRelease', ''), commit


def published_commit(tag, *, stable_only):
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?', tag):
        raise ValueError('Select a published release tag.')
    release = json.loads(subprocess.check_output(
        ['gh', 'release', 'view', tag, '--repo', 'bidulelabs/athlete-panel', '--json', 'tagName,isDraft,isPrerelease']))
    if release['isDraft'] or release['tagName'] != tag:
        raise ValueError('Selected release is unpublished.')
    if stable_only and (release.get('isPrerelease') is not False or '-' in tag):
        raise ValueError('Automatic demo deployment requires a stable release.')
    return subprocess.check_output(
        ['git', 'rev-parse', '--verify', f'refs/tags/{tag}^{{commit}}'], text=True).strip()


def resolve(redeploy, requested_tag, *, manual=False):
    tag, expected = (requested_tag, None) if redeploy else live_release()
    commit = published_commit(tag, stable_only=redeploy and not manual)
    if expected is not None and commit != expected:
        raise ValueError('Live deployment commit differs from the published tag.')
    return tag, commit


def stage(tag, commit):
    for key in ('VERCEL_TOKEN', 'VERCEL_ORG_ID', 'VERCEL_PROJECT_ID'):
        if not os.environ.get(key):
            raise ValueError(f'Missing {key}.')
    result = subprocess.run([
        'npx', '--yes', 'vercel@68.5.0', 'deploy', '--prod', '--skip-domain', '--yes', '--json',
        '--token', os.environ['VERCEL_TOKEN'], '--env', 'ATHLETE_PANEL_PUBLIC_DEMO=true',
        '--build-env', f'ATHLETE_PANEL_COMMIT={commit}',
        '--meta', f'athletePanelCommit={commit}', '--meta', f'athletePanelRelease={tag}',
    ], stdout=subprocess.PIPE)
    if result.returncode:
        raise ValueError(f'Staging {tag} failed. The demo database has not been refreshed.')
    payload = json.loads(result.stdout)
    deployment = payload.get('deployment', payload)
    if (deployment.get('readyState') != 'READY' or deployment.get('target') != 'production'
            or not re.fullmatch('dpl_[A-Za-z0-9]+', deployment.get('id', ''))):
        raise ValueError('Staged production build is not ready.')
    return deployment['id']


def wait_for_promotion(deployment_id):
    deadline = time.monotonic() + 120
    last_error = None
    while (remaining := deadline - time.monotonic()) > 0:
        try:
            if serving_deployment_id(timeout=min(20, remaining)) == deployment_id:
                return
            last_error = None
        except HTTPError as error:
            if not 500 <= error.code < 600:
                raise
            last_error = error
        except (URLError, TimeoutError, ConnectionError, IncompleteRead) as error:
            last_error = error
        remaining = deadline - time.monotonic()
        if remaining > 0:
            time.sleep(min(5, remaining))
    raise ValueError(f'Could not confirm {DOMAIN} serves staged deployment {deployment_id}.') from last_error


def promote(deployment_id):
    if not re.fullmatch('dpl_[A-Za-z0-9]+', deployment_id):
        raise ValueError('Expected the staged deployment ID.')
    project = os.environ['VERCEL_PROJECT_ID']
    if serving_deployment_id() != deployment_id:
        vercel(f'v10/projects/{project}/promote/{deployment_id}', method='POST')
        wait_for_promotion(deployment_id)
    print(f'{DOMAIN} serves {deployment_id}.')


if __name__ == '__main__':
    if os.environ.get('ATHLETE_PANEL_PUBLIC_DEMO') != 'true':
        sys.exit('Public demo mode is required.')
    with Path(os.environ['GITHUB_OUTPUT']).open('a') as output:
        if sys.argv[1:] == ['stage']:
            deployment_id = stage(os.environ['RELEASE_TAG'], os.environ['RELEASE_COMMIT'])
            print(f'id={deployment_id}', file=output)
        elif sys.argv[1:] == ['promote']:
            promote(os.environ['DEPLOYMENT_ID'])
        elif not sys.argv[1:]:
            tag, commit = resolve(os.environ['REDEPLOY'] == 'true', os.environ.get('RELEASE_TAG', ''),
                                  manual=os.environ.get('MANUAL_REDEPLOY') == 'true')
            print(f'tag={tag}\ncommit={commit}', file=output)
            print(f'Selected {tag} at {commit}.')
        else:
            sys.exit('Expected no argument (resolve release), stage or promote.')
