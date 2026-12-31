'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { ImportPreviewResult } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { CollapsiblePanel } from '../collapsible-panel';
import { ImportErrorList } from './import-error-list';
import { ImportRaceDayEdits } from './import-race-day-edits';

function RetireConfirmField({
  missingCount,
  error,
  defaultValue,
}: {
  missingCount: number;
  error?: string;
  defaultValue?: string;
}) {
  const t = useTranslations('admin.import');
  const [value, setValue] = useState(defaultValue ?? '');

  return (
    <Field
      id="import-retire-confirm"
      label={t('retireConfirmLabel', { count: missingCount })}
      hint={t('retireConfirmHint', { count: missingCount })}
      error={error}
      required
    >
      <input
        id="import-retire-confirm"
        name="confirmRetireCount"
        type="text"
        inputMode="numeric"
        required
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={fieldDescribedBy('import-retire-confirm', { hasHint: true, hasError: Boolean(error) })}
        className={`${inputClasses(Boolean(error))} max-w-[12rem] text-base tabular-nums`}
      />
    </Field>
  );
}

export function ImportPreviewPanel({
  preview,
  commitAction,
  retireConfirmError,
  retireConfirmDefaultValue,
}: {
  preview: ImportPreviewResult;
  commitAction: (payload: FormData) => void;
  retireConfirmError?: string;
  retireConfirmDefaultValue?: string;
}) {
  const locale = useLocale();
  const t = useTranslations('admin.import');
  const tShared = useTranslations('admin.shared');
  const datasetLabel = t(`datasets.${preview.datasetType}` as 'datasets.jra-graded');
  const datasetDisplay = preview.season ? `${datasetLabel} (${preview.season})` : datasetLabel;
  const needsRetireConfirm = preview.retireMissing && preview.summary.missing.length > 0;
  const hasBlockingMissing = !preview.retireMissing && preview.summary.missing.length > 0;

  return (
    <section aria-labelledby="import-preview-heading" className="flex flex-col gap-6 border-t border-rule pt-6">
      <div className="space-y-2">
        <h2 id="import-preview-heading" tabIndex={-1} className="text-[1.4rem] font-semibold text-ink focus-visible:outline-[3px] focus-visible:outline-ink">
          {t('step2Heading')}
        </h2>
        <p className="rr-prose text-base text-muted">{t('step2Intro', { dataset: datasetDisplay })}</p>
      </div>

      <dl className="grid grid-cols-2 gap-4 border-y border-rule py-4 min-[768px]:grid-cols-5">
        <div><dt className="text-base text-muted">{t('countTotal')}</dt><dd className="text-[1.4rem] font-semibold text-ink tabular-nums">{preview.summary.totalRows}</dd></div>
        <div><dt className="text-base text-muted">{t('countAdded')}</dt><dd className="text-[1.4rem] font-semibold text-ink tabular-nums">{preview.summary.added}</dd></div>
        <div><dt className="text-base text-muted">{t('countChanged')}</dt><dd className="text-[1.4rem] font-semibold text-ink tabular-nums">{preview.summary.changed}</dd></div>
        <div><dt className="text-base text-muted">{t('countUnchanged')}</dt><dd className="text-[1.4rem] font-semibold text-ink tabular-nums">{preview.summary.unchanged}</dd></div>
        <div><dt className="text-base text-muted">{t('countMissing')}</dt><dd className="text-[1.4rem] font-semibold text-ink tabular-nums">{preview.summary.missing.length}</dd></div>
      </dl>

      {hasBlockingMissing ? (
        <section
          aria-labelledby="import-missing-blocked-heading"
          className="rounded-[6px] border-2 border-finish bg-surface p-4 text-base text-ink"
        >
          <p id="import-missing-blocked-heading" tabIndex={-1} className="font-semibold text-finish focus-visible:outline-[3px] focus-visible:outline-ink">
            {t('missingBlockedHeading', { count: preview.summary.missing.length })}
          </p>
          <p className="mt-1">{t('missingBlockedBody')}</p>
          <ul className="mt-2 list-disc pl-6 text-muted">
            {preview.summary.missing.slice(0, 20).map((key) => <li key={key} dir="auto">{key}</li>)}
          </ul>
          {preview.summary.missing.length > 20 ? (
            <p className="mt-2 text-base font-medium text-muted">
              {t('missingMoreCount', { count: preview.summary.missing.length - 20 })}
            </p>
          ) : null}
        </section>
      ) : null}

      <ImportErrorList preview={preview} />
      <ImportRaceDayEdits summary={preview.summary} />

      {preview.sampleRows.length > 0 ? (
        <CollapsiblePanel title={t('sampleRowsTitle', { count: preview.sampleRows.length })}>
          <ul className="list-none divide-y divide-rule p-0 text-base">
            {preview.sampleRows.map((row) => (
              <li key={`${row.line}-${row.key}`} className="py-2">
                <span className="font-mono text-muted">#{row.line}</span>{' '}
                <span className="font-semibold text-ink" dir="auto">{row.key}</span>{' '}
                <span className="text-muted" dir="auto">{row.label}</span>
              </li>
            ))}
          </ul>
        </CollapsiblePanel>
      ) : null}

      {preview.canCommit && preview.previewToken && preview.contentHash ? (
        <form action={commitAction} noValidate className="flex flex-col gap-5 rounded-[6px] border-2 border-ink bg-surface p-5">
          <h3 className="text-[1.2rem] font-semibold text-ink">{t('step3Heading')}</h3>
          <p className="rr-prose text-base text-muted">{t('step3Intro')}</p>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="previewToken" value={preview.previewToken} />
          <input type="hidden" name="contentHash" value={preview.contentHash} />
          <p className="break-all text-base text-muted tabular-nums">
            {t('hashLabel')}: <span className="font-mono">{preview.contentHash.slice(0, 16)}</span>
          </p>
          {needsRetireConfirm ? (
            <RetireConfirmField
              key={preview.previewToken}
              missingCount={preview.summary.missing.length}
              error={retireConfirmError}
              defaultValue={retireConfirmDefaultValue}
            />
          ) : null}
          <div>
            <SubmitButton label={t('commitButton')} pendingLabel={tShared('working')} variant="primary" />
          </div>
        </form>
      ) : null}
    </section>
  );
}
