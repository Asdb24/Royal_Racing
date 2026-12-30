import { readRevalidateSecret } from '@/env';
import { resolveImportCacheTags, type ContentCacheTag } from '@/lib/cache-tags';
import type { FileImportReport } from './types';

export type RevalidationResult =
  | { status: 'skipped'; reason: 'not_configured' }
  | { status: 'revalidated'; tags: ContentCacheTag[] }
  | { status: 'failed'; httpStatus: number }
  | { status: 'unreachable'; message: string };

export function selectChangedImportFiles<T extends Pick<FileImportReport, 'file' | 'added' | 'changed' | 'retired'>>(
  files: readonly T[],
): T[] {
  return files.filter((f) => f.added > 0 || f.changed > 0 || (f.retired?.length ?? 0) > 0);
}

export async function notifyCacheRevalidation(
  files: readonly { file: string }[],
  opts?: {
    siteUrl?: string;
    secret?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<RevalidationResult> {
  const siteUrl = (opts?.siteUrl ?? process.env.SITE_URL)?.trim();
  const secret = readRevalidateSecret(
    opts?.secret !== undefined ? { REVALIDATE_SECRET: opts.secret } : process.env,
  );

  if (!siteUrl || !secret) {
    return { status: 'skipped', reason: 'not_configured' };
  }

  const tags = resolveImportCacheTags(files);
  const endpoint = `${siteUrl.replace(/\/+$/, '')}/api/internal/revalidate`;
  const fetchImpl = opts?.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': secret,
      },
      body: JSON.stringify({ tags }),
      signal: AbortSignal.timeout(opts?.timeoutMs ?? 3000),
    });

    if (!response.ok) {
      return { status: 'failed', httpStatus: response.status };
    }
    return { status: 'revalidated', tags };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: 'unreachable', message };
  }
}
