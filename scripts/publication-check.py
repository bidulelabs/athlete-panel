#!/usr/bin/env python3
"""Inspect exact Git index/ref bytes, or current non-ignored candidates. No uploads."""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import git_snapshot


PRIVATE_FILES = json.loads((Path(__file__).resolve().parent / 'lib/private-files.json').read_text())

ALLOWED_COMMIT_EMAILS = frozenset({
    'noreply@github.com',
})

ALLOWED_COMMIT_EMAIL_DOMAINS = (
    'users.noreply.github.com',
    'users.noreply.gitlab.com',
    'users.noreply.codeberg.org',
    'example.com',
    'example.org',
    'example.net',
    'localhost',
)

ALLOWED_COMMIT_EMAIL_TLDS = (
    '.example',
    '.invalid',
    '.localhost',
    '.test',
)


def git(*args, cwd=None):
    return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL, cwd=cwd)


def is_private_path(path, policy=PRIVATE_FILES):
    rel = Path(path)
    parts = rel.parts
    posix = rel.as_posix()
    if any(p in policy['names'] for p in parts):
        return True
    for part in parts:
        if part.startswith('.env') and part != '.env.example':
            return True
        if part.endswith(tuple(policy['suffixes'])) or part.lower().endswith(tuple(policy['caseInsensitiveSuffixes'])):
            return True
    for prefix in policy.get('paths', []):
        norm = prefix.strip('/')
        if posix == norm or posix.startswith(norm + '/') or f'/{norm}/' in f'/{posix}/':
            return True
    return False


def is_allowed_commit_email(email):
    addr = email.strip().lower()
    if '@' not in addr:
        return False
    if addr in ALLOWED_COMMIT_EMAILS:
        return True
    local, domain = addr.rsplit('@', 1)
    if not local or not domain:
        return False
    if any(domain == allowed or domain.endswith('.' + allowed) for allowed in ALLOWED_COMMIT_EMAIL_DOMAINS):
        return True
    if any(domain.endswith(tld) for tld in ALLOWED_COMMIT_EMAIL_TLDS):
        return True
    return False


def commit_email_findings(revision, cwd=None):
    records = git('log', '-z', '--format=%H%x1f%ae%x1f%ce', revision, cwd=cwd).split(b'\0')
    for raw in records:
        if not raw:
            continue
        sha, author_email, committer_email = raw.decode('utf-8', errors='replace').split('\x1f', 2)
        short = sha[:12]
        if not is_allowed_commit_email(author_email):
            yield f'commit:{short}', 0, 'personal-commit-author-email'
        if not is_allowed_commit_email(committer_email):
            yield f'commit:{short}', 0, 'personal-commit-committer-email'


def findings(path, body):
    if is_private_path(path):
        yield 0, 'private-or-generated-file'
    text = body.decode('utf-8', errors='replace')
    rules = {
        'personal-home-path': (
            r'(?:\b[A-Za-z]:(?:\\{1,2}|/)[Uu]sers(?:\\{1,2}|/)[A-Za-z0-9_.-]+'
            r'|(?<![A-Za-z0-9_.-])(?<!:/)/(?:Users|home|root)/[A-Za-z0-9_.-]+)'
        ),
        'private-key': r'-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----',
        'github-token': r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b',
        'aws-access-key': r'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b',
        'anthropic-token': r'\bsk-ant-[A-Za-z0-9_-]{20,}\b',
        'openai-token': r'\bsk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b',
        'vercel-token': r'\b(?:vercel_[A-Za-z0-9_-]{20,}|vcp_[A-Za-z0-9]{20,})\b',
        'slack-token': r'\bxox[baprs]-[0-9A-Za-z-]{10,}\b',
        'google-api-key': r'\bAIza[0-9A-Za-z_-]{35}\b',
        'jwt': r'\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b',
    }
    for rule, pattern in rules.items():
        for match in re.finditer(pattern, text):
            yield text.count('\n', 0, match.start()) + 1, rule


def working_files(paths):
    for raw in sorted(paths):
        path = raw.decode('utf-8')
        try:
            yield path, None, Path(path).read_bytes()
        except OSError:
            yield path, None, None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--staged', action='store_true')
    group.add_argument('--ref')
    group.add_argument('--worktree', '--working-tree', action='store_true')
    parser.add_argument('--inventory', help='Write path/hash inventory to an ignored local file')
    args = parser.parse_args()
    os.chdir(git('rev-parse', '--show-toplevel').decode().rstrip('\n'))
    if args.worktree:
        revision = 'working candidates (not a release commit)'
        deleted = set(git('ls-files', '--deleted', '-z').split(b'\0'))
        paths = {
            p for p in git('ls-files', '--cached', '--others', '--exclude-standard', '-z').split(b'\0')
            if p and p not in deleted
        }
        files = working_files(paths)
    else:
        revision = git('rev-parse', '--verify', args.ref + '^{commit}').decode().strip() if args.ref else 'index'
        files = git_snapshot.blobs(git_snapshot.entries(revision if args.ref else None))
    inventory, errors, media = [], [], []
    for path, _, body in files:
        if body is None:
            errors.append((path, 0, 'unreadable-file'))
            continue
        inventory.append({'path': path, 'sha256': hashlib.sha256(body).hexdigest()})
        errors.extend((path, line, rule) for line, rule in findings(path, body))
        if Path(path).suffix.lower() in {'.png', '.jpg', '.jpeg', '.gif', '.pdf', '.mp4'}:
            media.append(path)
    if args.ref:
        errors.extend(commit_email_findings(revision))
    if args.inventory:
        out = Path(args.inventory)
        if '.runtime' not in out.parts:
            parser.error('Inventories must be kept under .runtime/')
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps({'source': revision, 'files': inventory, 'manualMediaReview': media}, indent=2))
    for path, line, rule in errors:
        print(f'{path}:{line}: {rule} (value withheld)')
    print(f'Inspected {len(inventory)} exact files from {revision}; {len(errors)} findings; {len(media)} media files need visual privacy/rights review.')
    print('Also run Gitleaks against Git history. Pattern scans cannot prove absence of private data.')
    return bool(errors)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.CalledProcessError):
        sys.exit('Publication failed: unreadable-file (value withheld). Check git status and git fsck.')
