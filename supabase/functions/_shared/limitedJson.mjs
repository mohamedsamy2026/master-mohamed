/**
 * Bounded JSON reader for unauthenticated Edge Function endpoints.
 * A declared Content-Length is only an early hint: the stream is checked too.
 */
export class RequestBodyError extends Error {
  constructor(status) {
    super(status === 413 ? 'Request body too large' : status === 408 ? 'Request body timeout' : 'Invalid JSON request body');
    this.name = 'RequestBodyError';
    this.status = status;
  }
}

export async function readLimitedBytes(request, maxBytes) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new RequestBodyError(413);
  if (!request.body) throw new RequestBodyError(400);

  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, 8000);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (timedOut) throw new RequestBodyError(408);
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new RequestBodyError(413);
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readLimitedJsonObject(request, maxBytes = 2048) {
  const bytes = await readLimitedBytes(request, maxBytes);
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
    return parsed;
  } catch {
    throw new RequestBodyError(400);
  }
}
