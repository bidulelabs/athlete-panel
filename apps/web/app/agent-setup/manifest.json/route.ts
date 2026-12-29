import { createHash } from 'node:crypto';
import { isDeployedPluginEnabled } from '../../../../../packages/host/src/plugins';
import { runningApplicationVersion } from '../../api/application-version';

export const dynamic = 'force-dynamic';
const digest = /^[a-f0-9]{64}$/;

// Preserve the exact signed bytes. The launcher verifies the publisher signature.
function matchesRelease(raw: string) {
  const build = runningApplicationVersion();
  if (build.kind !== 'commit' || Buffer.byteLength(raw) > 65536) return false;
  const matchesBuild = (item: { commit: string; version: string }) =>
    item.commit === build.revision && item.version === build.version;
  try {
    const { signed, signature } = JSON.parse(raw);
    const { release, inventory } = signed;
    return (
      signed.format === 1 &&
      Number.isSafeInteger(signed.sequence) &&
      signed.sequence > 0 &&
      digest.test(signed.keyId) &&
      typeof signature === 'string' &&
      /^[A-Za-z0-9+/]{86}==$/.test(signature) &&
      matchesBuild(release) &&
      digest.test(release.sourceDigest) &&
      /@sha256:[a-f0-9]{64}$/.test(release.image) &&
      inventory.format === 1 &&
      matchesBuild(inventory) &&
      createHash('sha256')
        .update(JSON.stringify(inventory) + '\n')
        .digest('hex') === process.env.ATHLETE_PANEL_AGENT_INVENTORY
    );
  } catch {
    return false;
  }
}

export function GET() {
  const raw = process.env.ATHLETE_PANEL_AGENT_MANIFEST;
  if (!isDeployedPluginEnabled('agent-bridge') || !raw || !matchesRelease(raw))
    return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  return new Response(raw, {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
