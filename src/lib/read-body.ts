/** Reads a request body as raw bytes, or returns null once it goes past `maxBytes`, whatever length it declared. */
export async function readBodyBytesWithLimit(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

/** Reads a request body as text, or returns null once it goes past `maxBytes`, whatever length it declared. */
export async function readBodyWithLimit(request: Request, maxBytes: number): Promise<string | null> {
  const bytes = await readBodyBytesWithLimit(request, maxBytes);
  return bytes === null ? null : Buffer.from(bytes).toString('utf8');
}
