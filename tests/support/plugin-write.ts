import type { Request } from '@playwright/test';
import { operationContract } from '@athlete-panel/contracts';

// Reads such as history details and workout attachments also use authenticated POST.
// Treat unknown plugin operations and multipart uploads as writes.
export function isPluginWrite(request: Request) {
  if (request.method() !== 'POST') return false;
  const path = new URL(request.url()).pathname;
  if (!path.startsWith('/api/plugins/')) return false;
  const [, , , plugin, operation, extra] = path.split('/');
  return (
    !!extra || !plugin || !operation || operationContract(plugin, operation)?.readOnly !== true
  );
}
