import { assert } from '../../../../../../packages/host/src/errors';
import { failure } from '../../../../../../packages/host/src/http';
import { withServerPlugin } from '../../../../../../packages/host/src/plugins';
import { isPublicDemo } from '../../../../../../packages/host/src/public-demo';
import { checkSchema } from '../../../../../../packages/host/src/schema';

export async function POST(request: Request) {
  try {
    assert(
      !isPublicDemo(),
      'public_demo_restricted',
      'Apple Health uploads are disabled in the public demo.',
      403,
    );
    return await withServerPlugin('apple-health', async () => {
      await checkSchema();
      const { receiveAppleUpload } =
        await import('../../../../../../plugins/apple-health/public/server');
      await receiveAppleUpload(request);
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    });
  } catch (error) {
    return failure(error);
  }
}
