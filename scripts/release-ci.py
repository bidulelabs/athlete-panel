#!/usr/bin/env python3
"""Transfer and publish the exact tested image. Publication is an explicit CI command."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import image_identity

ROOT = Path(__file__).resolve().parents[1]
IMAGE = 'athlete-panel:release-check'
REHEARSAL_KINDS = ['release', 'hosted', 'hosted-registry', 'adoption-caddy', 'adoption-external']


def command_diagnostic(args, stderr='', code=None):
    # Never print arguments, URLs or arbitrary remote output in public Actions logs.
    # Classify known failures into bounded, actionable messages instead.
    words = [str(arg) for arg in args]
    operations = [('docker', 'push'), ('docker', 'pull'), ('docker', 'load'),
                  ('docker', 'image', 'inspect'), ('gh', 'release', 'upload'),
                  ('gh', 'release', 'download'), ('gh', 'release', 'create'),
                  ('gh', 'release', 'edit'), ('gh', 'release', 'view'), ('git', 'rev-parse'),
                  ('git', 'fetch'), ('git', 'merge-base')]
    operation = next((' '.join(parts) for parts in operations if words[:len(parts)] == list(parts)), 'Release command')
    detail = (stderr.decode(errors='replace') if isinstance(stderr, bytes) else stderr or '').lower()
    reasons = [
        (r'permission denied|denied|unauthorized|forbidden|authentication|status (?:401|403)|http (?:401|403)', 'Access denied; check registry/package and release permissions.'),
        (r'rate limit|too many requests|429', 'Rate limit reached; retry after the service limit resets.'),
        (r'no space left|disk quota', 'Insufficient disk space; check runner storage.'),
        (r'timed? out|timeout|connection|network|no such host|resolve host|lookup', 'Network request failed; check connectivity and retry.'),
        (r'certificate|tls|x509', 'TLS verification failed; check certificates and service availability.'),
        (r'already exists|already_exists|422|conflict', 'Remote contents conflict; inspect existing assets before retrying.'),
        (r'not found|does not exist|404', 'Required image, tag or asset was not found.'),
    ]
    reason = next((message for pattern, message in reasons if re.search(pattern, detail)),
                  'Unclassified failure; inspect service availability and the selected artifact. Raw output withheld.')
    return f'{operation} failed' + (f' (exit {code})' if isinstance(code, int) else '') + ': ' + reason


def run(args, **kwargs):
    try:
        return subprocess.run([str(arg) for arg in args], text=True, capture_output=True, check=True, **kwargs).stdout.strip()
    except subprocess.CalledProcessError as error:
        raise ValueError(command_diagnostic(args, error.stderr, error.returncode)) from None


def checksum(path):
    with Path(path).open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def read_metadata(image):
    container = run(['docker', 'create', image])
    try:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'metadata.json'
            run(['docker', 'cp', container + ':/app/.athlete-panel-release.json', path])
            return json.loads(path.read_text())
    finally:
        run(['docker', 'rm', container])


def inspect(image):
    return json.loads(run(['docker', 'image', 'inspect', image]))[0]


def export_image(directory, commit):
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / 'image.tar'
    if target.exists(): raise ValueError('Existing image archive was preserved.')
    info, metadata = inspect(IMAGE), read_metadata(IMAGE)
    if info['Os'] != 'linux' or info['Architecture'] != 'amd64': raise ValueError('Release images must be Linux AMD64.')
    if metadata.get('commit') != commit: raise ValueError('Built commit differs from checkout.')
    run(['docker', 'save', '-o', target, IMAGE])
    identity = image_identity.identify(IMAGE, run, archive=target)
    # Tested content is config + ordered rootfs, independent of registry envelope.
    identity = {key: value for key, value in identity.items() if key not in {'manifestDigest', 'indexDigest'}}
    record = {'format': 2, 'commit': commit, 'imageId': info['Id'], 'identity': identity, 'metadata': metadata, 'sha256': checksum(target)}
    (directory / 'candidate.json').write_text(json.dumps(record, indent=2) + '\n')
    return record


def verify_image(directory, commit):
    record = json.loads((directory / 'candidate.json').read_text())
    if record.get('format') not in {1, 2} or record.get('commit') != commit:
        raise ValueError('Candidate belongs to a different commit or artifact format.')
    if checksum(directory / 'image.tar') != record['sha256']: raise ValueError('Image archive checksum mismatch.')
    run(['docker', 'load', '-i', directory / 'image.tar'])
    info = inspect(IMAGE)
    identity = image_identity.identify(IMAGE, run, archive=directory / 'image.tar')
    image_identity.verify(identity, record.get('identity'), record['imageId'])
    if info['Os'] != 'linux' or info['Architecture'] != 'amd64':
        raise ValueError('Loaded image identity/platform differs from the tested candidate.')
    if read_metadata(IMAGE) != record['metadata'] or record['metadata'].get('commit') != commit:
        raise ValueError('Loaded release metadata differs from the tested candidate.')
    return record


def remote_image(reference):
    result = subprocess.run(['docker', 'pull', reference], text=True, capture_output=True)
    if result.returncode:
        # Authentication, timeout and rate limiting are not evidence of absence.
        if any(message in result.stderr.lower() for message in ['manifest unknown', 'name unknown', 'manifest not found']): return None
        raise ValueError(command_diagnostic(['docker', 'pull'], result.stderr, result.returncode) + ' Existing image tags were not replaced.')
    return inspect(reference)


def existing_release(repository, tag):
    result = subprocess.run(['gh', 'release', 'view', tag, '--repo', repository, '--json', 'assets,isDraft,isPrerelease,targetCommitish'], capture_output=True, text=True)
    if result.returncode:
        if 'release not found' in result.stderr.lower(): return None
        raise ValueError(command_diagnostic(['gh', 'release', 'view'], result.stderr, result.returncode) + ' Existing releases were preserved.')
    return json.loads(result.stdout)


def verify_release_tag(tag, commit, version):
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?', tag) or tag[1:] != version:
        raise ValueError('Release tag must match the package version.')
    if run(['git', 'rev-parse', 'refs/tags/' + tag + '^{commit}'], cwd=ROOT) != commit:
        raise ValueError('Tag no longer identifies the verified commit.')
    prerelease = '-' in tag
    if not prerelease:
        # Refresh on every attempt; a stale tracking ref is not evidence of main membership.
        # The GitHub tag ruleset is the permission boundary, not this versioned script.
        run(['git', 'fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main'], cwd=ROOT, timeout=60)
        command = ['git', 'merge-base', '--is-ancestor', commit, 'refs/remotes/origin/main']
        result = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
        if result.returncode == 1:
            raise ValueError('Stable releases must reference a commit on origin/main. Use a prerelease version to test a feature branch.')
        if result.returncode:
            raise ValueError(command_diagnostic(command, result.stderr, result.returncode))
    return prerelease


def changelog_entry(commit, tag):
    try:
        changelog = run(['git', 'show', f'{commit}:docs/changelog.md'], cwd=ROOT)
    except ValueError:
        raise ValueError('Cannot read docs/changelog.md from the verified release commit.') from None

    # Only level-two headings delimit releases. Keep subsections and fenced upgrade examples intact.
    title = re.compile(re.escape(tag) + r' \(\d{4}-\d{2}-\d{2}\)')
    entries, current, fence = [], None, None
    for line in changelog.splitlines():
        marker = re.match(r' {0,3}(`{3,}|~{3,})(.*)$', line)
        if fence:
            if marker and marker[1].startswith(fence) and not marker[2].strip():
                fence = None
        elif marker:
            fence = marker[1]
        elif heading := re.match(r'^ {0,3}##[ \t]+(.+?)\s*$', line):
            current = None
            if title.fullmatch(heading[1]):
                current = []
                entries.append(current)
            continue
        if current is not None:
            current.append(line)
    if len(entries) != 1 or not any(line.strip() for line in entries[0]):
        raise ValueError(f'docs/changelog.md must contain exactly one nonempty "## {tag} (YYYY-MM-DD)" entry.')
    return '\n'.join(entries[0]).strip('\n')


def release_notes(repository, tag, commit, digest, prerelease, entry):
    warning = 'Prerelease: test on a separate instance with its own database, storage and synthetic data.\n\n' if prerelease else ''
    docs = f'https://github.com/{repository}/blob/{tag}/docs'
    guide = f'{docs}/development.md'
    return warning + f"""## What changed in {tag}

{entry}

## Upgrade an existing managed server

Download `athlete-panel-deploy.tgz` and its `.sha256` file from **Assets** below. [Verify and extract this release’s bundle]({guide}#verify-the-bundle) in a new directory. Keep your recovery keys and run the following from that directory with the same account and operator state:

```sh
python3 scripts/hosted.py upgrade
```

[Managed upgrade guide]({guide}#coordinated-upgrades-and-plugin-activation)

## Fresh install

Tested platform: Linux AMD64 (x86-64). Follow the [fresh install guide]({guide}#private-server-installation) to prepare your server. Download `athlete-panel-deploy.tgz` and `athlete-panel-deploy.tgz.sha256` from **Assets** below. [Verify and extract the bundle]({guide}#verify-the-bundle), then run this command with your domain:

```sh
python3 scripts/hosted.py install --domain training.example.com --backup-directory "$HOME/athlete-panel-backups"
```

[Full changelog]({docs}/changelog.md)

Commit: `{commit}`

Image: `{digest}`
"""


def sign_agent(image, metadata, output, repository, tag, release, private_key):
    # A resumed draft must reproduce the original bytes, including its first sequence.
    sequence = os.environ.get('GITHUB_RUN_NUMBER')
    if release and any(asset['name'] == 'agent-manifest.json' for asset in release['assets']):
        previous = output / 'previous'; previous.mkdir()
        run(['gh', 'release', 'download', tag, '--repo', repository, '--pattern', 'agent-manifest.json', '--dir', previous])
        sequence = str(json.loads((previous / 'agent-manifest.json').read_text())['signed']['sequence'])
    if not sequence or not sequence.isdecimal():
        raise ValueError('Provide a monotonically increasing publication sequence.')
    directory = output / 'tested-agent'
    container = run(['docker', 'create', image])
    try:
        run(['docker', 'cp', container + ':/app/apps/web/.next/standalone/apps/web/public/agent-setup', directory])
    finally:
        run(['docker', 'rm', container])
    source = output / 'metadata.json'
    source.write_text(json.dumps(metadata))
    # Never include the private key in a process argument, candidate, release or image.
    env = {k: os.environ[k] for k in ('PATH', 'ATHLETE_PANEL_AGENT_NEXT_KEY') if k in os.environ}
    release_id = run(['node', ROOT / 'scripts/sign-agent.mjs', directory, source, image, output, sequence],
                     input=private_key, env=env)
    if not re.fullmatch('[a-f0-9]{64}', release_id):
        raise ValueError('Agent signing did not return a release ID.')
    return release_id


def publish(directory, commit, repository, tag, evidence_directory):
    signing_key = os.environ.pop('ATHLETE_PANEL_AGENT_SIGNING_KEY', None)
    if os.environ.get('ATHLETE_PANEL_REQUIRE_AGENT_SIGNING') == 'true' and not signing_key:
        raise ValueError('Configure the protected publication signing key before publishing.')
    if not re.fullmatch('[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repository): raise ValueError('Invalid repository.')
    record = verify_image(directory, commit)
    prerelease = verify_release_tag(tag, commit, record['metadata']['version'])
    release_flags = ['--prerelease', '--latest=false'] if prerelease else ['--prerelease=false']
    evidence = []
    for kind in REHEARSAL_KINDS:
        entry = json.loads((evidence_directory / (kind + '.json')).read_text())
        if entry.get('commit') != commit or entry.get('result') != 'succeeded':
            raise ValueError('Missing or mismatched successful rehearsal evidence.')
        if entry.get('identity'):
            image_identity.verify(entry['identity'], record.get('identity'), record['imageId'])
        elif record.get('identity') or entry.get('imageId') != record['imageId']:
            raise ValueError('Missing or mismatched successful rehearsal image identity.')
        if record.get('format') == 2 and kind.startswith('adoption-'):
            ingress = kind.removeprefix('adoption-')
            if not any(value.get('ingress') == ingress and value.get('result') == 'succeeded' for value in entry.get('adoption', [])):
                raise ValueError('Successful adoption/upgrade/recovery evidence is missing.')
        evidence.append(entry)
    release = existing_release(repository, tag)
    if release and not release['isDraft'] and release['isPrerelease'] != prerelease:
        raise ValueError('Published release classification differs from its tag; review it explicitly. Existing release was preserved.')
    changes = changelog_entry(commit, tag) if not release or release['isDraft'] else None
    repo = 'ghcr.io/' + repository.lower()
    references = [repo + ':' + tag, repo + ':sha-' + commit]
    existing = [remote_image(ref) for ref in references]
    tested_id = inspect(IMAGE)['Id']
    for ref, info in zip(references, existing):
        if info:
            pinned = next(value for value in info['RepoDigests'] if value.startswith(repo + '@sha256:'))
            actual = image_identity.identify(ref, run, pinned)
            image_identity.verify(actual, record.get('identity'), record['imageId'])
    # Loading a remote tag may retag local names; always publish by the verified immutable ID.
    for ref, info in zip(references, existing):
        if info is None:
            run(['docker', 'tag', tested_id, ref]); run(['docker', 'push', ref])
    resolved = remote_image(references[0])
    digest = next(value for value in resolved['RepoDigests'] if value.startswith(repo + '@sha256:'))
    run(['docker', 'pull', digest])
    published_identity = image_identity.identify(digest, run, digest)
    image_identity.verify(published_identity, record.get('identity'), record['imageId'])
    if read_metadata(digest) != record['metadata']:
        raise ValueError('Published digest differs from the verified image; release bundle was not published.')
    with tempfile.TemporaryDirectory() as folder:
        output = Path(folder)
        spec = importlib.util.spec_from_file_location('package_release', ROOT / 'scripts/package-release.py')
        packager = importlib.util.module_from_spec(spec); spec.loader.exec_module(packager)
        bundle = output / 'athlete-panel-deploy.tgz'
        agent_id = sign_agent(digest, record['metadata'], output, repository, tag, release, signing_key) if signing_key else None
        packager.package_release(digest, bundle, commit, published_identity, output / 'agent-manifest.json' if agent_id else None)
        identity = {'format': 2, 'commit': commit, 'image': digest, 'imageId': record['imageId'], 'identity': published_identity,
                    'sourceDigest': record['metadata']['sourceDigest'], 'bundleSha256': checksum(bundle)}
        if agent_id: identity['agentReleaseId'] = agent_id
        (output / 'release-record.json').write_text(json.dumps(identity, indent=2) + '\n')
        (output / 'verification.json').write_text(json.dumps({'release': identity, 'rehearsals': evidence}, indent=2) + '\n')
        names = ['athlete-panel-deploy.tgz', 'athlete-panel-deploy.tgz.sha256', 'release-record.json', 'verification.json']
        if agent_id: names += ['agent-manifest.json', 'athlete-panel.mjs']
        if release:
            present = {asset['name'] for asset in release['assets']}
            downloaded = output / 'existing'; downloaded.mkdir()
            for name in names:
                if name in present:
                    run(['gh', 'release', 'download', tag, '--repo', repository, '--pattern', name, '--dir', downloaded])
                    if name == 'verification.json':
                        if json.loads((downloaded / name).read_text()).get('release') != identity:
                            raise ValueError('Published verification belongs to another release.')
                    elif checksum(downloaded / name) != checksum(output / name):
                        raise ValueError('Existing release asset differs; it was preserved.')
                elif not release['isDraft']:
                    raise ValueError('Published release is missing an expected asset; repair it explicitly.')
            missing = [output / name for name in names if name not in present]
            # Persist the sequence before any asset whose bytes depend on it.
            if agent_id and 'agent-manifest.json' not in present:
                missing.remove(output / 'agent-manifest.json')
                run(['gh', 'release', 'upload', tag, '--repo', repository, output / 'agent-manifest.json'])
            if missing: run(['gh', 'release', 'upload', tag, '--repo', repository, *missing])
        if changes is not None:
            notes = output / 'notes.txt'
            notes.write_text(release_notes(repository, tag, commit, digest, prerelease, changes), encoding='utf-8')
            if not release:
                run(['gh', 'release', 'create', tag, '--repo', repository, '--verify-tag', '--draft', '--title', tag,
                     *release_flags, '--notes-file', notes, *(output / name for name in (['agent-manifest.json'] if agent_id else names))])
                if agent_id:
                    run(['gh', 'release', 'upload', tag, '--repo', repository, *(output / name for name in names if name != 'agent-manifest.json')])
            # Refresh a resumed draft's notes as part of publishing it. Never edit a published release.
            draft_notes = ['--notes-file', notes] if release else []
            run(['gh', 'release', 'edit', tag, '--repo', repository, '--draft=false', *release_flags, *draft_notes])
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a') as outputs:
            print('published_stable=' + ('true' if changes is not None and not prerelease else 'false'), file=outputs)
    print('Published the tested image and matching deployment bundle: ' + digest)


def rehearse(kind, commit, output):
    output.parent.mkdir(parents=True, exist_ok=True)
    phases = output.with_name(kind + '-phases.json')
    is_adoption = kind.startswith('adoption-')
    if is_adoption:
        command = [sys.executable, 'scripts/rehearse-adoption.py', '--image', IMAGE, '--ingress', kind.removeprefix('adoption-')]
    else:
        command = [sys.executable, 'scripts/rehearse-release.py' if kind == 'release' else 'scripts/rehearse-hosted.py', '--image', IMAGE]
        if kind == 'hosted-registry': command.append('--registry')
    if kind != 'release': command += ['--report', str(phases)]
    started = time.monotonic()
    result = subprocess.run(command)
    rehearsal_report = json.loads(phases.read_text()) if phases.exists() else []
    output.write_text(json.dumps({'scenario': kind, 'commit': commit, 'imageId': inspect(IMAGE)['Id'], 'identity': image_identity.identify(IMAGE, run),
                                 'seconds': round(time.monotonic() - started, 3),
                                 'operations': [] if is_adoption else rehearsal_report, 'adoption': rehearsal_report if is_adoption else [],
                                 'result': 'succeeded' if result.returncode == 0 else 'failed'}, indent=2) + '\n')
    if result.returncode: raise ValueError('Container rehearsal failed.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['export', 'verify', 'publish', 'rehearse'])
    parser.add_argument('--directory', type=Path, default=Path('.runtime/release-candidate'))
    parser.add_argument('--commit', required=True)
    parser.add_argument('--repository'); parser.add_argument('--tag')
    parser.add_argument('--evidence-directory', type=Path, default=Path('.runtime/release-evidence'))
    parser.add_argument('--kind', choices=REHEARSAL_KINDS)
    args = parser.parse_args()
    if not re.fullmatch('[a-f0-9]{40}', args.commit): parser.error('A full commit SHA is required.')
    try:
        if args.command == 'export': export_image(args.directory, args.commit)
        elif args.command == 'verify': verify_image(args.directory, args.commit)
        elif args.command == 'rehearse':
            if not args.kind: parser.error('--kind is required')
            rehearse(args.kind, args.commit, args.evidence_directory / (args.kind + '.json'))
        else:
            if not args.repository or not args.tag: parser.error('--repository and --tag are required')
            publish(args.directory, args.commit, args.repository, args.tag, args.evidence_directory)
    except ValueError as error:
        parser.exit(1, str(error) + '\nExisting release assets were preserved.\n')
    except subprocess.CalledProcessError as error:
        parser.exit(1, command_diagnostic(error.cmd, error.stderr, error.returncode) + '\nExisting release assets were preserved.\n')
    except subprocess.TimeoutExpired as error:
        parser.exit(1, command_diagnostic(error.cmd, 'timeout') + '\nExisting release assets were preserved.\n')
    except (OSError, KeyError, subprocess.SubprocessError):
        parser.exit(1, 'Release operation failed. Review candidate identity, checksums, tag/version, registry access and existing release assets. No existing release assets were overwritten.\n')


if __name__ == '__main__': main()
