"""Container hardening invariants for compose.yml, Dockerfile and release rehearsal."""
from pathlib import Path
import re
import shlex
import unittest


ROOT = Path(__file__).resolve().parents[2]


def _compose_blocks(text):
    """Extract top-level x-application and each service block under services:."""
    blocks = {}
    lines = text.splitlines()
    current = None
    in_services = False
    for line in lines:
        if re.match(r'^x-application:', line):
            current = 'x-application'
            in_services = False
            blocks[current] = [line]
            continue
        if re.match(r'^services:\s*$', line):
            in_services = True
            current = None
            continue
        if re.match(r'^[a-zA-Z0-9_-]+:', line):
            in_services = False
            current = None
            continue
        if in_services:
            match = re.match(r'^  ([a-zA-Z0-9_-]+):\s*$', line)
            if match:
                current = match.group(1)
                blocks[current] = [line]
                continue
        if current is not None:
            blocks[current].append(line)
    return {name: '\n'.join(content) for name, content in blocks.items()}


class ContainerHardening(unittest.TestCase):
    def test_postgres_client_scopes_both_apt_calls_and_requires_success(self):
        action = (ROOT / '.github/actions/setup-workspace/action.yml').read_text()
        self.assertIn('cp /etc/apt/sources.list.d/ubuntu.sources "$sources/base/"', action)
        self.assertIn('Dir::Etc::sourcelist="$sources/pgdg.list"', action)
        self.assertIn('Dir::Etc::sourceparts="$sources/base"', action)
        self.assertIn('signed-by=$sources/pgdg.asc', action)
        self.assertEqual([line.strip() for line in action.splitlines() if 'apt-get' in line], [
            'sudo apt-get "${apt_sources[@]}" -o APT::Update::Error-Mode=any update',
            'sudo apt-get "${apt_sources[@]}" install -y postgresql-client-17',
        ])
        self.assertNotIn('continue-on-error', action)

    def test_compose_hardens_backup_recovery_caddy_and_db_without_root_or_dac_override(self):
        compose = (ROOT / 'compose.yml').read_text()
        self.assertNotIn('DAC_OVERRIDE', compose)
        self.assertNotRegex(compose, r"""user:\s*['"]?0:0['"]?""")

        blocks = _compose_blocks(compose)
        for required in ('x-application', 'db', 'web', 'worker', 'admin', 'caddy', 'backup', 'recovery'):
            self.assertIn(required, blocks)

        app = blocks['x-application']
        self.assertIn('security_opt: [no-new-privileges:true]', app)
        self.assertIn('cap_drop: [ALL]', app)
        self.assertIn('driver: json-file', app)
        self.assertIn('max-size: 10m', app)
        self.assertIn("max-file: '3'", app)

        for service in ('backup', 'recovery'):
            block = blocks[service]
            self.assertIn('<<: *application', block)
            self.assertIn("user: '${BACKUP_UID:-1000}:${BACKUP_GID:-1000}'", block)
            self.assertNotIn('cap_add:', block)

        caddy = blocks['caddy']
        self.assertIn('security_opt: [no-new-privileges:true]', caddy)
        self.assertIn('cap_drop: [ALL]', caddy)
        self.assertIn('cap_add: [NET_BIND_SERVICE]', caddy)
        self.assertIn('driver: json-file', caddy)
        self.assertIn('max-size: 10m', caddy)
        self.assertIn("max-file: '3'", caddy)

        db = blocks['db']
        self.assertIn('security_opt: [no-new-privileges:true]', db)
        self.assertIn('driver: json-file', db)
        self.assertIn('max-size: 10m', db)
        self.assertIn("max-file: '3'", db)

    def test_dockerfile_keeps_runtime_app_read_only_for_node_user(self):
        dockerfile = (ROOT / 'Dockerfile').read_text()
        self.assertIn('chmod a+rX,go-w', dockerfile)
        self.assertNotIn('--chown=node:node', dockerfile)

        stages = [stage for stage in re.split(r'(?m)^FROM\s+', dockerfile) if stage.strip()]
        runtime_stage = next((stage for stage in stages if 'AS runtime' in stage.splitlines()[0]), None)
        self.assertIsNotNone(runtime_stage)

        app_copies = []
        user_index = None
        cmd_index = None
        lines = runtime_stage.splitlines()
        for index, line in enumerate(lines):
            stripped = line.strip()
            if stripped.startswith('COPY '):
                words = shlex.split(stripped)
                if words[-2:] == ['/app', '/app']:
                    app_copies.append(words)
            elif stripped == 'USER node':
                user_index = index
            elif stripped.startswith('CMD '):
                cmd_index = index

        self.assertEqual(app_copies, [['COPY', '--from=build', '/app', '/app']])
        self.assertIsNotNone(user_index)
        self.assertIsNotNone(cmd_index)
        self.assertLess(user_index, cmd_index)

    def test_release_rehearsal_passes_runner_uid_and_gid_to_compose(self):
        rehearsal = (ROOT / 'scripts/rehearse-release.py').read_text()
        self.assertIn('BACKUP_UID=str(os.getuid())', rehearsal)
        self.assertIn('BACKUP_GID=str(os.getgid())', rehearsal)


if __name__ == '__main__':
    unittest.main()
