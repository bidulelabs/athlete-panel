"""Read Git blobs by ID, without filters, checkout, or index writes."""
from pathlib import Path
import subprocess


def entries(revision=None):
    command = (['ls-tree', '--full-tree', '-rz', revision] if revision else
               ['ls-files', '--full-name', '--stage', '-z', '--', ':/'])
    records = subprocess.check_output(['git', *command], stderr=subprocess.DEVNULL)
    result = []
    for row in records.split(b'\0'):
        if not row:
            continue
        metadata, path = row.split(b'\t', 1)
        mode, second, third = metadata.split()
        if not revision and third != b'0':
            raise ValueError('Resolve unmerged index entries before checking publication.')
        result.append((path.decode(), mode, third if revision else second))
    return sorted(result)


def blobs(files):
    # One process per snapshot. Request by object ID so paths with newlines
    # cannot change the batch protocol. Limit memory to a single file at a time.
    with subprocess.Popen(['git', 'cat-file', '--batch'], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as reader:
        for path, mode, oid in files:
            reader.stdin.write(oid + b'\n')
            reader.stdin.flush()
            header = reader.stdout.readline().split()
            if len(header) != 3 or header[:2] != [oid, b'blob']:
                raise ValueError('Expected a readable Git blob.')
            size = int(header[2])
            body = reader.stdout.read(size)
            if len(body) != size or reader.stdout.read(1) != b'\n':
                raise ValueError('Incomplete Git blob.')
            yield path, mode, body
    if reader.returncode:
        raise ValueError('Git could not read the entire snapshot.')


def materialize(files, root: Path):
    for path, mode, body in blobs(files):
        if mode not in (b'100644', b'100755') or Path(path).is_absolute() or '..' in Path(path).parts:
            raise ValueError('Expected regular repository files.')
        target = root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as out:
            out.write(body)
        if mode == b'100755':
            target.chmod(0o755)
