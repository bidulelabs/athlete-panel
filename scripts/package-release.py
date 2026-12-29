#!/usr/bin/env python3
"""Create a small digest-pinned deployment bundle locally. Never builds or publishes images."""
import argparse
import hashlib
import io
import gzip
import json
import re
from pathlib import Path
import tarfile
from hosted import image_reference, ROOT, OperationError


def package_release(image, output, commit=None, identity=None, agent_manifest=None):
    image_reference(image)
    if '@sha256:' not in image: raise ValueError('Release bundles require an immutable registry digest, not a tag.')
    if commit is not None and not re.fullmatch('[a-f0-9]{40}', commit): raise ValueError('Use the full Git commit SHA.')
    output = Path(output)
    checksum = output.with_name(output.name + '.sha256')
    if output.exists() or checksum.exists(): raise ValueError('Choose a new output filename; existing bundles are preserved.')
    contents = {
        'scripts/hosted.py': (ROOT / 'scripts/hosted.py').read_bytes(),
        'scripts/image_identity.py': (ROOT / 'scripts/image_identity.py').read_bytes(),
        'scripts/hosted_adoption.py': (ROOT / 'scripts/hosted_adoption.py').read_bytes(),
        'scripts/hosted_rehearsal.py': (ROOT / 'scripts/hosted_rehearsal.py').read_bytes(),
        'release.json': (json.dumps({'format': 2 if identity else 1, 'image': image, **({'identity': identity} if identity else {}), **({'commit': commit} if commit else {})}, indent=2) + '\n').encode(),
        'README.txt': b'''Athlete Panel deployment bundle
Requires Linux, Docker Compose v2, Buildx and Python 3.10+. No host Node/pnpm or source build.
Use only a bundle/image from a publisher you trust. Nothing here provisions DNS or remote storage.

Fresh installation (configure DNS first; private local backups are the default):
  python3 scripts/hosted.py install --domain training.example.com --backup-directory "$HOME/athlete-panel-backups"
For remote backups, mount dedicated NFS/SMB/SSHFS storage first, then use:
  python3 scripts/hosted.py install --domain training.example.com --backup-mode remote --backup-directory /mnt/offsite/athlete-panel
The chosen mode persists. Remote storage failure never falls back to local.
Local backups are encrypted and verified, but do not protect against loss of the server.
Upgrade an existing managed installation from the new bundle directory:
  python3 scripts/hosted.py upgrade
Inspect/resume an interrupted operation:
  python3 scripts/hosted.py status
  python3 scripts/hosted.py resume
Create an additional verified backup:
  python3 scripts/hosted.py backup
Test a completed backup without changing live services:
  python3 scripts/hosted.py restore-test
Recover a selected snapshot into a NEW database (later changes are absent):
  python3 scripts/hosted.py recover --archive /mnt/offsite/athlete-panel/recorded.fgr --confirm-recovery

Keep ~/.local/share/athlete-panel/hosted private and persistent across releases.
Keep .env, .secrets/backup-key, installation.json and (for remote mode) .secrets/backup-storage.json
in a separately protected recovery kit. Archives cannot replace missing keys.
Use the same --state PATH before each subcommand if using a custom state location.
Do not run fresh installation over an older manual/local installation.
For a supported existing Compose installation, use adopt --dry-run with explicit
project/context/files/env/ingress, then confirm the returned fingerprint.
See the release operations guide for the support matrix and recovery kit.
Do not replace custom plugins with a stock image without reviewing compatibility.
See scripts/hosted.py --help and the release's development/operations guide for advanced recovery.
''',
    }
    if agent_manifest is not None:
        payload = Path(agent_manifest).read_bytes()
        signed = json.loads(payload)['signed']
        if len(payload) > 65536 or signed['release']['image'] != image or signed['release']['commit'] != commit:
            raise ValueError('Signed agent files do not match the deployment bundle.')
        contents['agent-manifest.json'] = payload
        descriptor = json.loads(contents['release.json'])
        descriptor['agentManifest'] = hashlib.sha256(payload).hexdigest()
        contents['release.json'] = (json.dumps(descriptor, indent=2) + '\n').encode()
    # Explicit allowlist: never collect checkout .env, exports, plugins or application source.
    with output.open('xb') as destination:
        with gzip.GzipFile(fileobj=destination, mode='wb', filename='', mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode='w') as archive:
                for name, data in contents.items():
                    info = tarfile.TarInfo(name); info.size = len(data); info.mode = 0o644; info.mtime = 0
                    archive.addfile(info, io.BytesIO(data))
    with checksum.open('x') as destination:
        destination.write(hashlib.sha256(output.read_bytes()).hexdigest() + '  ' + output.name + '\n')
    return output


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', required=True); parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--commit')
    args = parser.parse_args()
    try:
        package_release(args.image, args.output, args.commit)
        print('Deployment bundle and checksum created locally. Nothing was published.')
    except (OSError, ValueError, OperationError) as error:
        parser.exit(1, str(error) + '\n')
