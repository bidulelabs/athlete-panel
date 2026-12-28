import { createHash } from 'node:crypto';
import { runningApplicationVersion } from '../../api/application-version';

// The installer supplies only public metadata verified against the image inventory.
export const dynamic = 'force-dynamic';
export function GET() {
  const raw = process.env.ATHLETE_PANEL_AGENT_MANIFEST;
  const build = runningApplicationVersion();
  if (raw && raw.length <= 65536 && build.kind === 'commit') {
    const { signed } = JSON.parse(raw);
    if (
      signed.release.commit === build.revision &&
      signed.release.version === build.version &&
      createHash('sha256')
        .update(JSON.stringify(signed.inventory) + '\n')
        .digest('hex') === process.env.ATHLETE_PANEL_AGENT_INVENTORY
    )
      return new Response(raw, {
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
  }
  return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
}
