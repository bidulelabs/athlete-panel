#!/usr/bin/env python3
"""Create synthetic packaging probes or inspect them in a locally built image."""
import argparse
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = json.loads((ROOT / 'tests/fixtures/packaging.json').read_text())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['create', 'verify'])
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--image')
    args = parser.parse_args()
    if args.action == 'create':
        for name in FIXTURES['excluded'] + FIXTURES['included']:
            path = args.root / name
            if path.exists(): raise RuntimeError('Packaging fixture collision: ' + name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('synthetic-packaging-fixture-only\n')
            if name in FIXTURES['included']:
                # Simulate a restrictive umask 077 checkout so container builds must normalize modes.
                path.chmod(0o600)
                current = path.parent
                while current != args.root and current.name in {'deep', 'packaging-fixture'}:
                    current.chmod(0o700)
                    current = current.parent
    else:
        if not args.image: parser.error('verify requires --image')
        script = """const fs=require('node:fs'), f=JSON.parse(process.argv[1]);
for(const p of f.excluded) if(fs.existsSync('/app/'+p)) throw Error('Private file included: '+p);
for(const p of [...f.included,...f.required]) if(!fs.existsSync('/app/'+p)) throw Error('Required file missing: '+p);
const notices=fs.readFileSync('/app/THIRD_PARTY_NOTICES.md','utf8');
const sdk='/app/node_modules/@garmin/fitsdk/';
const version=JSON.parse(fs.readFileSync(sdk+'package.json','utf8')).version;
if(!fs.existsSync(sdk+'LICENSE.txt') || !notices.includes('@garmin/fitsdk@'+version))
  throw Error('Review the installed FIT license and notice before release');
const css=fs.readdirSync('/app/node_modules/.pnpm').filter(name=>/^lightningcss(-[^@]+)?@/.test(name));
for(const name of css) if(!notices.includes('lightningcss@'+name.split('@')[1]))
  throw Error('Review the Lightning CSS notice for '+name);
console.log('FIT SDK', version, 'Lightning CSS package directories', css);
console.log('Synthetic private files excluded; required source retained.');"""
        subprocess.run(['docker', 'run', '--rm', args.image, 'node', '-e', script, json.dumps(FIXTURES)], check=True)
        restore_check = (
            "import {readFileSync,realpathSync,statSync} from 'node:fs';"
            "const f=JSON.parse(process.argv[1]);"
            "JSON.parse(readFileSync('/app/package.json','utf8'));"
            "JSON.parse(readFileSync('/app/.athlete-panel-release.json','utf8'));"
            "for(const p of f.included) readFileSync('/app/'+p,'utf8');"
            "const pkgMode=statSync('/app/package.json').mode;"
            "if((pkgMode&0o022)!==0||(pkgMode&0o111)!==0)throw Error('Unexpected package.json mode: '+pkgMode.toString(8));"
            "const tsxMode=statSync(realpathSync('/app/node_modules/.bin/tsx')).mode;"
            "if((tsxMode&0o111)!==0o111)throw Error('Expected executable mode on tsx: '+tsxMode.toString(8));"
            "const mod=await import('./scripts/restore.ts');"
            "if(typeof mod.restoreBackup!=='function')throw Error('Restore entry point missing');"
        )
        subprocess.run([
            'docker', 'run', '--rm', '--network', 'none',
            '--user', '65534:65534', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
            args.image, 'node', '--import', 'tsx', '--input-type=module', '-e', restore_check, json.dumps(FIXTURES),
        ], check=True)


if __name__ == '__main__':
    main()
