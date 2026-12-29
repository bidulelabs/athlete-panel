"""Observe candidate PR scopes. Never supply job conditions or skip tests."""
import json
import os
from pathlib import Path
import re
import subprocess


def git(*args):
    return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL, timeout=30)


def classify(diff, expected_count=None):
    # Raw -z emits (header, path) pairs. With renames disabled a move is a
    # deletion and an addition. Only edits of existing regular files qualify.
    *fields, end = diff.split(b'\0')
    if end or not fields or len(fields) % 2:
        return 'full', 'empty or incomplete diff'
    paths = set(fields[1::2])
    if len(paths) * 2 != len(fields) or (expected_count is not None and
            (type(expected_count) is not int or expected_count != len(paths))):
        return 'full', 'inconsistent file list'
    if not all(re.fullmatch(rb':100644 100644 [0-9a-f]{40} [0-9a-f]{40} M', header)
               for header in fields[::2]):
        return 'full', 'file added, removed, moved or changed type'
    if all(re.fullmatch(rb'docs/(features|roadmap|how-it-works|plans/[a-z0-9-]+)\.md', path)
           and b'release' not in path for path in paths):
        return 'prose', 'only existing allowlisted documentation'
    if paths == {b'plugins/charts/year-recap.css'}:
        return 'year recap', 'stylesheet only, selector isolation unproven'
    return 'full', 'mixed or unmapped changes'


def observe(event, repository):
    try:
        if event['action'] not in ('opened', 'synchronize', 'reopened', 'ready_for_review',
                                   'converted_to_draft'):
            return 'full', 'edit, retarget or unknown action'
        pr = event['pull_request']
        base, head = pr['base'], pr['head']
        if (not repository or base['ref'] != 'main' or
                not base['repo']['full_name'] == head['repo']['full_name'] == repository):
            return 'full', 'fork or unexpected base'
        if not isinstance(pr['labels'], list) or not all(
                isinstance(label['name'], str) and label['name'] and
                label['name'] not in ('verify-containers', 'verify-full') for label in pr['labels']):
            return 'full', 'explicit verification or invalid labels'
        revisions = base['sha'], head['sha']
        if not all(re.fullmatch('[a-f0-9]{40}', rev) for rev in revisions):
            return 'full', 'invalid revision'
        if git('rev-parse', '--is-shallow-repository').strip() != b'false':
            return 'full', 'shallow history'
        common, = git('merge-base', '--all', *revisions).splitlines()
        diff = git('diff', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff',
                   '-z', common, head['sha'], '--')
        return classify(diff, pr.get('changed_files'))
    except (KeyError, TypeError, ValueError, OSError, subprocess.SubprocessError):
        return 'full', 'invalid event or unavailable unique merge base'


if __name__ == '__main__':
    try:
        event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_bytes())
        scope, reason = observe(event, os.environ['GITHUB_REPOSITORY'])
    except (KeyError, OSError, ValueError):
        scope, reason = 'full', 'event unavailable'
    print(f'**Verification: full.** Candidate: {scope} ({reason}). No tests skipped by scope.')
