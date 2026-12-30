import { describe, expect, it, vi } from 'vitest';
import { resolveImportCacheTags } from '@/lib/cache-tags';
import { revalidateAfterImport, revalidateAfterProject } from './cli';
import { selectChangedImportFiles } from './revalidate';

describe('CLI revalidation scoping', () => {
  it('maps race-series.csv to races tag', () => {
    expect(resolveImportCacheTags([{ file: 'race-series.csv' }])).toEqual(['races']);
    expect(resolveImportCacheTags([{ file: 'venues.csv' }, { file: 'race-series.csv' }])).toEqual(['races', 'venues']);
  });

  it('selects only files that added, changed, or retired rows', () => {
    const changed = selectChangedImportFiles([
      { file: 'venues.csv', added: 0, changed: 0, missing: [] },
      { file: 'horses.csv', added: 0, changed: 1, missing: [] },
      { file: 'seasons/2027.csv', added: 0, changed: 0, missing: [], retired: ['old-race'] },
    ]);
    expect(changed.map((f) => f.file)).toEqual(['horses.csv', 'seasons/2027.csv']);
  });

  it('revalidates only changed files on import and skips when nothing changed', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    const opts = { siteUrl: 'https://races.example', secret: 'r'.repeat(40), fetchImpl: fetchMock };

    await revalidateAfterImport([
      { file: 'venues.csv', added: 0, changed: 0, missing: [] },
      { file: 'seasons/2027.csv', added: 0, changed: 0, missing: [] },
    ], opts);
    expect(fetchMock).not.toHaveBeenCalled();

    await revalidateAfterImport([
      { file: 'venues.csv', added: 0, changed: 0, missing: [] },
      { file: 'horses.csv', added: 1, changed: 0, missing: [] },
    ], opts);
    expect(fetchMock).toHaveBeenCalledOnce();
    const callInit = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(callInit?.body))).toEqual({ tags: ['horses'] });
  });

  it('revalidates races after project only when created > 0', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    const opts = { siteUrl: 'https://races.example', secret: 'r'.repeat(40), fetchImpl: fetchMock };

    await revalidateAfterProject(2028, 0, opts);
    expect(fetchMock).not.toHaveBeenCalled();

    await revalidateAfterProject(2028, 12, opts);
    expect(fetchMock).toHaveBeenCalledOnce();
    const callInit = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(callInit?.body))).toEqual({ tags: ['races'] });
  });
});
