import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ALL_CONTENT_CACHE_TAGS, revalidateContentTags } from '@/lib/page-data';

export const dynamic = 'force-dynamic';

const requestSchema = z
  .object({
    tags: z.array(z.enum(ALL_CONTENT_CACHE_TAGS)).min(1).max(3).optional(),
  })
  .strict();

function secretsMatch(expected: string | undefined, provided: string | null): boolean {
  if (!expected || !provided) {
    return false;
  }
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!secretsMatch(process.env.REVALIDATE_SECRET, request.headers.get('x-revalidate-secret'))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  let body: unknown = {};
  const raw = await request.text();
  if (raw.trim().length > 0) {
    try {
      body = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid_tags' }, { status: 400 });
  }

  const revalidated = revalidateContentTags(parsed.data.tags);
  return NextResponse.json({ revalidated }, { status: 200 });
}
