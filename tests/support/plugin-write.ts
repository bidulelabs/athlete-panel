import type { Request } from '@playwright/test';
import { operationContract } from '@athlete-panel/contracts';

type ApiRequest = Pick<Request, 'method' | 'url'>;

// Reads such as history details and workout attachments also use authenticated POST.
// Treat unknown plugin operations and multipart uploads as writes.
function isReadOnlyOperation(path: string) {
  const [, , , plugin, operation, ...extra] = path.split('/');
  if (!plugin || !operation || extra.length) return false;
  return operationContract(plugin, operation)?.readOnly === true;
}

export function isPluginWrite(request: ApiRequest) {
  if (request.method() !== 'POST') return false;
  const path = new URL(request.url()).pathname;
  return path.startsWith('/api/plugins/') && !isReadOnlyOperation(path);
}

// Some flows also guard non-plugin endpoints and methods other than POST.
export function isApiWrite(request: ApiRequest) {
  if (request.method() === 'GET') return false;
  const path = new URL(request.url()).pathname;
  if (request.method() === 'POST' && path.startsWith('/api/plugins/')) {
    return !isReadOnlyOperation(path);
  }
  return path.startsWith('/api/');
}
