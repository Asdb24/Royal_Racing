import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { ImportActionState } from '@/app/[locale]/admin/_actions/import-action-state';
import { INITIAL_IMPORT_ACTION_STATE } from '@/app/[locale]/admin/_actions/import-action-state';
import { loadMessages } from '@/i18n/messages';
import type { ImportPreviewResult } from '@/modules/admin';
import { ImportColumnGuide } from './import-column-guide';
import { ImportErrorList } from './import-error-list';
import { resolveImportFocusTargetId } from './import-focus';
import { ImportPreviewPanel } from './import-preview-panel';
import { ImportStatusRegion } from './import-workflow';

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function makePreview(overrides: Partial<ImportPreviewResult> = {}): ImportPreviewResult {
  return {
    datasetType: 'jra-graded',
    season: 2029,
    fileName: 'jra-graded.csv',
    originalFilename: 'jra-graded.csv',
    summary: { file: 'jra-graded.csv', added: 1, changed: 0, unchanged: 0, missing: [], totalRows: 1 },
    sampleRows: [],
    errors: [],
    blocked: [],
    adminConflicts: [],
    retireMissing: false,
    overwriteAdminEdits: false,
    canCommit: true,
    previewToken: 'tok-abc-123',
    contentHash: '0123456789abcdef0123456789abcdef',
    ...overrides,
  };
}

async function renderEn(node: ReactNode): Promise<string> {
  const messages = await loadMessages('en');
  return renderToStaticMarkup(
    createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' }, node),
  );
}

const COMMITTED_STATE: ImportActionState = {
  attemptId: 2,
  updatedAt: 20,
  phase: 'committed',
  committed: {
    fileName: 'jra-graded.csv', datasetType: 'jra-graded', season: 2029,
    added: 1, changed: 0, unchanged: 0, missing: 0, retired: 0, contentHash: 'abc',
  },
};

const BLOCKER_CASES: Array<[string, ImportPreviewResult, string]> = [
  ['canCommit', makePreview({ canCommit: true }), 'import-preview-heading'],
  ['errors', makePreview({ canCommit: false, errors: [{ code: 'EMPTY_FILE' }], summary: { file: 'a.csv', added: 0, changed: 0, unchanged: 0, missing: ['x'], totalRows: 0 } }), 'import-errors-heading'],
  ['missing rows blocked', makePreview({ canCommit: false, retireMissing: false, summary: { file: 'a.csv', added: 0, changed: 0, unchanged: 0, missing: ['x'], totalRows: 0 }, adminConflicts: [{ file: 'a.csv', key: 'k', table: 'venues' }] }), 'import-missing-blocked-heading'],
  ['admin conflicts', makePreview({ canCommit: false, retireMissing: true, adminConflicts: [{ file: 'a.csv', key: 'k', table: 'venues' }], blocked: [{ code: 'RETIRE_ADMIN_PROTECTED', file: 'a.csv', key: 'k', table: 'venues', referencedBy: ['admin'] }] }), 'import-admin-conflicts-heading'],
  ['retire blocked', makePreview({ canCommit: false, retireMissing: true, blocked: [{ code: 'RETIRE_ADMIN_PROTECTED', file: 'a.csv', key: 'k', table: 'venues', referencedBy: ['admin'] }] }), 'import-blocked-heading'],
  ['fallback preview heading', makePreview({ canCommit: false, retireMissing: true }), 'import-preview-heading'],
];

it('resolveImportFocusTargetId returns null on initial idle state', () => {
  expect(
    resolveImportFocusTargetId({
      commitIsLatest: false,
      previewState: INITIAL_IMPORT_ACTION_STATE,
      commitState: INITIAL_IMPORT_ACTION_STATE,
    }),
  ).toBeNull();
});

it('resolveImportFocusTargetId handles commit success and error states', () => {
  expect(resolveImportFocusTargetId({ commitIsLatest: true, previewState: INITIAL_IMPORT_ACTION_STATE, commitState: COMMITTED_STATE })).toBe('import-commit-success-heading');
  expect(resolveImportFocusTargetId({ commitIsLatest: true, previewState: INITIAL_IMPORT_ACTION_STATE, commitState: { attemptId: 2, updatedAt: 20, phase: 'error', preview: makePreview(), fieldErrors: { 'import-retire-confirm': 'Mismatch' } } })).toBe('import-retire-confirm');
  expect(resolveImportFocusTargetId({ commitIsLatest: true, previewState: INITIAL_IMPORT_ACTION_STATE, commitState: { attemptId: 2, updatedAt: 20, phase: 'error', preview: undefined, fieldErrors: { 'import-retire-confirm': 'Mismatch' } } })).toBe('import-action-alert');
  expect(resolveImportFocusTargetId({ commitIsLatest: true, previewState: INITIAL_IMPORT_ACTION_STATE, commitState: { attemptId: 2, updatedAt: 20, phase: 'error', message: 'Expired' } })).toBe('import-action-alert');
});

it('resolveImportFocusTargetId targets first field error or alert on preview error', () => {
  expect(resolveImportFocusTargetId({ commitIsLatest: false, previewState: { attemptId: 1, updatedAt: 10, phase: 'error', fieldErrors: { 'import-season': 'Bad', 'import-file': 'Missing' } }, commitState: INITIAL_IMPORT_ACTION_STATE })).toBe('import-file');
  expect(resolveImportFocusTargetId({ commitIsLatest: false, previewState: { attemptId: 1, updatedAt: 10, phase: 'error', fieldErrors: { 'import-season': 'Bad' } }, commitState: INITIAL_IMPORT_ACTION_STATE })).toBe('import-season');
  expect(resolveImportFocusTargetId({ commitIsLatest: false, previewState: { attemptId: 1, updatedAt: 10, phase: 'error', fieldErrors: { 'custom-field': 'Bad' } }, commitState: INITIAL_IMPORT_ACTION_STATE })).toBe('custom-field');
  expect(resolveImportFocusTargetId({ commitIsLatest: false, previewState: { attemptId: 1, updatedAt: 10, phase: 'error', message: 'Unauthorized' }, commitState: INITIAL_IMPORT_ACTION_STATE })).toBe('import-action-alert');
});

it('resolveImportFocusTargetId prioritizes preview blocker headings', () => {
  for (const [label, preview, expected] of BLOCKER_CASES) {
    expect(
      resolveImportFocusTargetId({
        commitIsLatest: false,
        previewState: { attemptId: 1, updatedAt: 10, phase: 'previewed', preview },
        commitState: INITIAL_IMPORT_ACTION_STATE,
      }),
      label,
    ).toBe(expected);
  }
});

describe('import component a11y and input preservation (A11Y-1, A11Y-9, FORM-5)', () => {
  it('renders ImportColumnGuide overflow wrapper as a keyboard-focusable labelled region', async () => {
    const html = await renderEn(
      createElement(ImportColumnGuide, { datasetLabel: 'Venues', columns: [{ name: 'slug', required: true, example: 'tokyo' }] }),
    );
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Column guide for Venues"');
  });

  it('renders programmatic focus target attributes on ImportErrorList headings', async () => {
    const preview = makePreview({
      canCommit: false,
      errors: [{ code: 'EMPTY_FILE' }],
      adminConflicts: [{ file: 'venues.csv', line: 2, key: 'tokyo', table: 'venues' }],
      blocked: [{ code: 'RETIRE_ADMIN_PROTECTED', file: 'venues.csv', key: 'kyoto', table: 'venues', referencedBy: ['admin'] }],
    });
    const html = await renderEn(createElement(ImportErrorList, { preview }));
    expect(html).toMatch(/id="import-errors-heading"[^>]*tabindex="-1"/);
    expect(html).toMatch(/id="import-admin-conflicts-heading"[^>]*tabindex="-1"/);
    expect(html).toMatch(/id="import-blocked-heading"[^>]*tabindex="-1"/);
  });

  it('renders focusable missing-rows heading and preserves retireConfirmDefaultValue on SSR', async () => {
    const blockedPreview = makePreview({ canCommit: false, retireMissing: false, summary: { file: 'jra-graded.csv', added: 0, changed: 0, unchanged: 0, missing: ['old-race'], totalRows: 0 } });
    const blockedHtml = await renderEn(createElement(ImportPreviewPanel, { preview: blockedPreview, commitAction: vi.fn() }));
    expect(blockedHtml).toMatch(/id="import-preview-heading"[^>]*tabindex="-1"/);
    expect(blockedHtml).toMatch(/id="import-missing-blocked-heading"[^>]*tabindex="-1"/);

    const retirePreview = makePreview({ canCommit: true, retireMissing: true, summary: { file: 'jra-graded.csv', added: 0, changed: 0, unchanged: 0, missing: ['r1', 'r2'], totalRows: 1 } });
    const retireHtml = await renderEn(createElement(ImportPreviewPanel, { preview: retirePreview, commitAction: vi.fn(), retireConfirmError: 'Enter exactly 2 to confirm retiring missing rows.', retireConfirmDefaultValue: '99' }));
    expect(retireHtml).toMatch(/id="import-retire-confirm"[^>]*value="99"/);
  });
});

describe('import alert removal and status region live control (A11Y-NEW-3)', () => {
  it('omits role="alert" on conditionally mounted import error and missing-rows blocks', async () => {
    const errorPreview = makePreview({
      canCommit: false,
      retireMissing: false,
      summary: { file: 'jra-graded.csv', added: 0, changed: 0, unchanged: 0, missing: ['old-race'], totalRows: 0 },
      errors: [{ code: 'EMPTY_FILE' }],
      adminConflicts: [{ file: 'venues.csv', line: 2, key: 'tokyo', table: 'venues' }],
      blocked: [{ code: 'RETIRE_ADMIN_PROTECTED', file: 'venues.csv', key: 'kyoto', table: 'venues', referencedBy: ['admin'] }],
    });
    const listHtml = await renderEn(createElement(ImportErrorList, { preview: errorPreview }));
    expect(listHtml).not.toContain('role="alert"');

    const panelHtml = await renderEn(createElement(ImportPreviewPanel, { preview: errorPreview, commitAction: vi.fn() }));
    expect(panelHtml).not.toContain('role="alert"');
  });

  it('silences live region only during client commit focus and wires aria-describedby', async () => {
    const ssrHtml = await renderEn(
      createElement(ImportStatusRegion, {
        isCommitted: true,
        commitMessage: 'Saved jra-graded.csv',
        previewCanCommit: false,
        silenceCommitLive: false,
      }),
    );
    expect(ssrHtml).toContain('role="status"');
    expect(ssrHtml).toContain('aria-live="polite"');
    expect(ssrHtml).toMatch(/id="import-commit-success-heading"[^>]*aria-describedby="import-commit-success-body"/);
    expect(ssrHtml).toContain('id="import-commit-success-body"');

    const clientHtml = await renderEn(
      createElement(ImportStatusRegion, {
        isCommitted: true,
        commitMessage: 'Saved jra-graded.csv',
        previewCanCommit: false,
        silenceCommitLive: true,
      }),
    );
    expect(clientHtml).toContain('role="status"');
    expect(clientHtml).toContain('aria-live="off"');
    expect(clientHtml).toMatch(/id="import-commit-success-heading"[^>]*aria-describedby="import-commit-success-body"/);
  });
});

describe('race days whose schedule an admin set', () => {
  it('names the days that keep it and the days that lose it, without blocking the import', async () => {
    const summary = { ...makePreview().summary, keptRaceDays: ['tokyo-2029-05-27'], lostRaceDays: ['nakayama-2029-01-07', 'nakayama-2029-01-08'] };
    const html = await renderEn(createElement(ImportPreviewPanel, { preview: makePreview({ summary }), commitAction: () => {} }));
    expect(html).toContain('1 race day keeps the schedule an admin set');
    expect(html).toContain('tokyo-2029-05-27');
    expect(html).toContain('2 race days lose the schedule an admin set');
    expect(html).toContain('nakayama-2029-01-08');
    expect(html).toContain('Commit import');
    expect(html).toContain('To use the file instead');
  });

  it('does not suggest overwriting once it is allowed, because the days left are over', async () => {
    const summary = { ...makePreview().summary, keptRaceDays: ['tokyo-2029-05-27'] };
    const html = await renderEn(createElement(ImportPreviewPanel, { preview: makePreview({ summary, overwriteAdminEdits: true }), commitAction: () => {} }));
    expect(html).toContain('no import changes them');
    expect(html).not.toContain('To use the file instead');
  });
});
