import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readRevalidateSecret } from '@/env';
import { ALL_CONTENT_CACHE_TAGS, revalidateContentTags } from '@/lib/page-data';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 4096;

const requestSchema = z
  .object({
    tags: z.array(z.enum(ALL_CONTENT_CACHE_TAGS)).min(1).max(3).optional(),
  })
  .strict();

function sha256Digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function secretsMatch(expected: string | undefined, provided: string | null): boolean {
  const trimmedProvided = provided?.trim();
  if (!expected || !trimmedProvided) {
    return false;
  }
  return timingSafeEqual(sha256Digest(expected), sha256Digest(trimmedProvided));
}

function isJsonContentType(headerValue: string | null): boolean {
  if (!headerValue) return false;
  const mediaType = headerValue.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return mediaType === 'application/json';
}

async function readBoundedBody(request: Request, maxBytes: number): Promise<string | null> {
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return null;
    }
  }

  const reader = request.body?.getReader();
  if (!reader) return '';

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

function jsonNoStore(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!secretsMatch(readRevalidateSecret(), request.headers.get('x-revalidate-secret'))) {
    return jsonNoStore({ error: 'forbidden' }, 403);
  }

  const raw = await readBoundedBody(request, MAX_BODY_BYTES);
  if (raw === null) {
    return jsonNoStore({ error: 'payload_too_large' }, 413);
  }

  let body: unknown = {};
  if (raw.trim().length > 0) {
    if (!isJsonContentType(request.headers.get('content-type'))) {
      return jsonNoStore({ error: 'unsupported_media_type' }, 415);
    }
    try {
      body = JSON.parse(raw);
    } catch {
      return jsonNoStore({ error: 'invalid_json' }, 400);
    }
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore({ error: 'invalid_tags' }, 400);
  }

  const revalidated = revalidateContentTags(parsed.data.tags);
  return jsonNoStore({ revalidated }, 200);
}
