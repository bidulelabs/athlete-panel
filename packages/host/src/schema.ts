import { connection } from './db';
import { registry, schemaSignature } from '../../../instance/registry.metadata';
import { installedPlugin, sameInstalledComposition } from '../../plugin-sdk/src';

export async function checkSchema() {
  const [signature] =
    await connection()`select value from host.settings where key='schemaSignature'`;
  if (signature?.value !== schemaSignature)
    throw new Error('Installed migrations are not supported by this application artifact.');
  const [row] = await connection()`select value from host.settings where key='composition'`;
  const expected = registry.map(installedPlugin);
  if (!row || !sameInstalledComposition(row.value, expected))
    throw new Error(
      'Installed composition/schema differs; run coordinated migrations before startup.',
    );
}
