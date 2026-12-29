// Publication runs outside the tested image. The private key arrives on stdin only.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const publicBytes = (key) => createPublicKey(key).export({ format: 'der', type: 'spki' });
const [directory, metadataFile, image, output, sequenceText] = process.argv.slice(2);
const sequence = Number(sequenceText);
const metadata = JSON.parse(readFileSync(metadataFile, 'utf8'));
const bytes = readFileSync(join(directory, 'inventory.json'));
const inventory = JSON.parse(bytes);
if (
  !Number.isSafeInteger(sequence) ||
  sequence <= 0 ||
  !/@sha256:[a-f0-9]{64}$/.test(image) ||
  !/^[a-f0-9]{40}$/.test(metadata.commit) ||
  !/^[a-f0-9]{64}$/.test(metadata.sourceDigest) ||
  inventory.format !== 1 ||
  inventory.commit !== metadata.commit ||
  inventory.version !== metadata.version ||
  !bytes.equals(Buffer.from(JSON.stringify(inventory) + '\n'))
)
  throw new Error('Agent inventory and release differ.');
for (const item of inventory.files) {
  if (
    !/^(?:client\.mjs|catalog\.json|contracts\.json|(?:references\/)?[a-z][a-z-]+\.md)$/.test(
      item.path,
    )
  )
    throw new Error('Unexpected public agent asset.');
  const path = join(directory, item.path);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size !== item.size || hash(readFileSync(path)) !== item.sha256)
    throw new Error('Agent asset verification failed.');
}
const key = createPrivateKey(readFileSync(0));
if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected the release Ed25519 key.');
const active = publicBytes(key);
const keys = [active.toString('base64')];
if (process.env.ATHLETE_PANEL_AGENT_NEXT_KEY) {
  const next = createPublicKey(process.env.ATHLETE_PANEL_AGENT_NEXT_KEY);
  if (next.asymmetricKeyType !== 'ed25519') throw new Error('Invalid next public key.');
  keys.push(next.export({ format: 'der', type: 'spki' }).toString('base64'));
}
const { version, commit, sourceDigest } = metadata;
const signed = {
  format: 1,
  keyId: hash(active),
  sequence,
  release: { version, commit, sourceDigest, image },
  inventory,
};
const payload = Buffer.from(JSON.stringify(signed));
const signature = sign(null, payload, key);
if (!verify(null, payload, createPublicKey(key), signature))
  throw new Error('Agent manifest verification failed.');
const manifest = { signed, signature: signature.toString('base64') };
const launcher = readFileSync(new URL('./agent-launcher.mjs', import.meta.url), 'utf8');
if (launcher.split('PUBLISHER_PUBLIC_KEYS').length !== 2)
  throw new Error('Invalid launcher template.');
writeFileSync(join(output, 'agent-manifest.json'), JSON.stringify(manifest) + '\n', { flag: 'wx' });
writeFileSync(
  join(output, 'athlete-panel.mjs'),
  launcher.replace('PUBLISHER_PUBLIC_KEYS', keys.join(',')),
  { flag: 'wx' },
);
console.log(hash(payload));
