import { AGENT_PROPOSAL_BYTES, workoutFileLimit } from '@athlete-panel/contracts';
import { readBytes, readJson } from '../../packages/host/src/http';
import { AppError, assert } from '../../packages/host/src/errors';
import type { ProposalUpload } from './proposal-files';

// Bound the stream before parsing multipart data, including requests with no Content-Length.
export async function readProposal(request: Request, authorizeFiles: () => Promise<void>) {
  const type = request.headers.get('content-type') ?? '';
  const uploads: ProposalUpload[] = [];
  if (!type.toLowerCase().startsWith('multipart/form-data;'))
    return { body: await readJson(request, AGENT_PROPOSAL_BYTES), uploads };
  await authorizeFiles();
  const bytes = await readBytes(
    request,
    workoutFileLimit + 16 * 1024,
    'The proposal and files exceed the upload limit. Reduce their combined size.',
  );
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(bytes), {
      headers: { 'content-type': type },
    }).formData();
  } catch {
    throw new AppError('invalid_upload', 'Send a proposal with its files.');
  }
  const parts = form.getAll('file');
  const metadata = form.get('proposal');
  assert(
    typeof metadata === 'string' &&
      Buffer.byteLength(metadata) <= AGENT_PROPOSAL_BYTES &&
      parts.length > 0 &&
      parts.length <= 10 &&
      [...form.keys()].length === parts.length + 1,
    'invalid_upload',
    'Send one proposal and up to 10 files.',
  );
  for (const file of parts) {
    assert(file instanceof File && file.size > 0, 'invalid_upload', 'Choose a non-empty file.');
    uploads.push({ name: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
  }
  try {
    return { body: JSON.parse(metadata) as unknown, uploads };
  } catch {
    throw new AppError('invalid_json', 'A valid proposal is required.');
  }
}
