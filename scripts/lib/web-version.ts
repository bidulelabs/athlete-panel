import { applicationVersionSchema } from '../../packages/contracts/src/application-version';
import { readPackageVersion } from './release-data';
import { sourceDigest } from './source-files';

export async function webVersion(root: string, development: boolean, commit?: string) {
  const version = await readPackageVersion(root);
  if (!development && commit)
    return applicationVersionSchema.parse({ version, kind: 'commit', revision: commit });
  return applicationVersionSchema.parse({
    version,
    kind: development ? 'source-at-startup' : 'source',
    revision: await sourceDigest(root),
  });
}
