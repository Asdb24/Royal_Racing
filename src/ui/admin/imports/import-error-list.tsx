import { useTranslations } from 'next-intl';
import { formatImporterIssue, formatRetireBlock } from '@/lib/admin-import-errors';
import type { ImportPreviewResult } from '@/modules/admin';

export function ImportErrorList({ preview }: { preview: ImportPreviewResult }) {
  const t = useTranslations('admin.import');
  const tContent = useTranslations('admin.content');
  const tImportFn = (key: string, values?: Record<string, string | number>) =>
    t(key as 'issues.EMPTY_FILE', values);
  const tContentFn = (key: string, values?: Record<string, string | number>) =>
    tContent(key as 'validation.REQUIRED', values);

  return (
    <div className="flex flex-col gap-5">
      {preview.errors.length > 0 ? (
        <section
          aria-labelledby="import-errors-heading"
          role="alert"
          className="rounded-[6px] border-2 border-finish bg-surface p-5"
        >
          <h3 id="import-errors-heading" tabIndex={-1} className="text-[1.15rem] font-semibold text-finish focus-visible:outline-[3px] focus-visible:outline-ink">
            {t('errorsHeading', { count: preview.errors.length })}
          </h3>
          <ul className="mt-3 list-none divide-y divide-rule p-0 text-base">
            {preview.errors.map((issue, idx) => {
              const err = formatImporterIssue(issue, tImportFn, tContentFn);
              return (
                <li key={`${err.line ?? 'f'}-${err.column ?? 'c'}-${idx}`} className="space-y-1 py-3">
                  <p className="font-semibold text-ink">
                    {err.line !== null ? t('errorLine', { line: err.line }) : t('errorFileLevel')}
                    {err.column ? ` · ${t('errorColumn', { column: err.column })}` : ''}
                  </p>
                  <p className="break-words text-finish" dir="auto">{err.message}</p>
                  <p className="text-muted">
                    {t('errorFixLabel')}: {err.fixHint}
                  </p>
                  {err.snippet ? (
                    <p className="break-all rounded-[4px] bg-mist px-2 py-1 font-mono text-ink" dir="auto">
                      {err.snippet}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {preview.adminConflicts.length > 0 ? (
        <section
          aria-labelledby="import-admin-conflicts-heading"
          role="alert"
          className="rounded-[6px] border-2 border-finish bg-surface p-5"
        >
          <h3 id="import-admin-conflicts-heading" tabIndex={-1} className="text-[1.15rem] font-semibold text-finish focus-visible:outline-[3px] focus-visible:outline-ink">
            {t('adminConflictsHeading', { count: preview.adminConflicts.length })}
          </h3>
          <p className="mt-2 text-base text-ink">{t('adminConflictsIntro')}</p>
          <ul className="mt-3 list-disc space-y-1 pl-6 text-base text-muted">
            {preview.adminConflicts.map((c, idx) => (
              <li key={`${c.table}-${c.key}-${idx}`} dir="auto">
                {c.file}{c.line ? ` (${t('errorLine', { line: c.line })})` : ''}: {c.key}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {preview.blocked.length > 0 ? (
        <section
          aria-labelledby="import-blocked-heading"
          role="alert"
          className="rounded-[6px] border-2 border-finish bg-surface p-5"
        >
          <h3 id="import-blocked-heading" tabIndex={-1} className="text-[1.15rem] font-semibold text-finish focus-visible:outline-[3px] focus-visible:outline-ink">
            {t('blockedHeading', { count: preview.blocked.length })}
          </h3>
          <ul className="mt-3 list-disc space-y-1 pl-6 text-base text-muted">
            {preview.blocked.map((b, idx) => (
              <li key={`${b.table}-${b.key}-${idx}`} dir="auto">
                {formatRetireBlock(b, tImportFn)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
