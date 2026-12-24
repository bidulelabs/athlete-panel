import { cookies } from 'next/headers';
import { servers } from '../../../../../../../../instance/registry.server';
import { requireSession, SESSION_COOKIE } from '../../../../../../../../packages/host/src/auth';
import { failure } from '../../../../../../../../packages/host/src/http';
import { withServerPlugin } from '../../../../../../../../packages/host/src/plugins';
import { isPublicDemo } from '../../../../../../../../packages/host/src/public-demo';
import { assert } from '../../../../../../../../packages/host/src/errors';
import type { ServerPlugin } from '../../../../../../../../packages/plugin-sdk/src';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; operation: string }> },
) {
  try {
    await requireSession((await cookies()).get(SESSION_COOKIE)?.value);
    assert(
      !isPublicDemo(),
      'public_demo_restricted',
      'Files are unavailable in the public demo.',
      403,
    );
    const { id, operation } = await params;
    return await withServerPlugin(id, async () => {
      const plugins: Record<string, ServerPlugin> = servers;
      const downloads = Object.hasOwn(plugins, id) ? plugins[id]?.downloads : undefined;
      const read =
        downloads && Object.hasOwn(downloads, operation) ? downloads[operation] : undefined;
      assert(read, 'not_found', 'Download unavailable.', 404);
      const file = await read(new URL(request.url).searchParams.get('id') ?? '', {
        actor: 'owner',
      });
      return new Response(new Uint8Array(file.bytes), {
        headers: {
          'Content-Type': file.type,
          'Content-Disposition': 'attachment',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        },
      });
    });
  } catch (e) {
    return failure(e);
  }
}
