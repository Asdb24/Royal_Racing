'use client';

import { useActionState, useEffect, useState, useSyncExternalStore } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { INITIAL_IMPORT_ACTION_STATE } from '@/app/[locale]/admin/_actions/import-action-state';
import {
  commitImportAction,
  previewImportAction,
} from '@/app/[locale]/admin/_actions/import-actions';
import { Link } from '@/i18n/navigation';
import type { DatasetMeta, ImportDatasetType } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { buttonClasses } from '@/ui/button';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { CollapsiblePanel } from '../collapsible-panel';
import { ContentCheckboxField } from '../content/content-fields';
import { ImportColumnGuide } from './import-column-guide';
import { resolveImportFocusTargetId } from './import-focus';
import { ImportPreviewPanel } from './import-preview-panel';

const SUBSCRIBE_NOOP = () => () => {};
const GET_CLIENT_MOUNTED = () => true;
const GET_SERVER_MOUNTED = () => false;

export function ImportStatusRegion({
  isCommitted,
  commitMessage,
  previewMessage,
  previewCanCommit,
  silenceCommitLive = false,
}: {
  isCommitted: boolean;
  commitMessage?: string;
  previewMessage?: string;
  previewCanCommit: boolean;
  silenceCommitLive?: boolean;
}) {
  const t = useTranslations('admin.import');
  const className = isCommitted
    ? 'rounded-[6px] border-2 border-turf bg-surface p-5 space-y-3'
    : previewMessage && previewCanCommit
      ? 'rounded-[6px] border border-turf bg-surface px-4 py-3 text-base font-medium text-ink'
      : 'sr-only';

  return (
    <div
      role="status"
      aria-live={isCommitted && silenceCommitLive ? 'off' : 'polite'}
      aria-atomic="true"
      className={className}
    >
      {isCommitted ? (
        <>
          <h2
            id="import-commit-success-heading"
            tabIndex={-1}
            aria-describedby={commitMessage ? 'import-commit-success-body' : undefined}
            className="text-[1.25rem] font-semibold text-ink focus-visible:outline-[3px] focus-visible:outline-ink"
          >
            {t('commitSuccessHeading')}
          </h2>
          <p id="import-commit-success-body" className="text-base text-ink">{commitMessage}</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/season" className={buttonClasses('primary')}>{t('viewSeasonLink')}</Link>
            <Link href="/admin/audit?entity=import" className={buttonClasses('quiet')}>{t('viewAuditLink')}</Link>
          </div>
        </>
      ) : (
        previewMessage ?? ''
      )}
    </div>
  );
}

function TemplateLinks({ datasets }: { datasets: readonly DatasetMeta[] }) {
  const t = useTranslations('admin.import');
  return (
    <CollapsiblePanel title={t('allTemplatesTitle')}>
      <ul className="grid list-none grid-cols-1 gap-2 p-0 min-[768px]:grid-cols-3">
        {datasets.map((item) => (
          <li key={item.type}>
            <a href={`/api/admin/import/template?type=${encodeURIComponent(item.type)}`} className="inline-flex min-h-[44px] items-center text-base text-ink underline hover:text-turf">
              {t(`datasets.${item.type}` as 'datasets.jra-graded')}
            </a>
          </li>
        ))}
      </ul>
    </CollapsiblePanel>
  );
}

export function ImportWorkflow({ datasets, defaultSeason, readOnly = false }: {
  datasets: readonly DatasetMeta[];
  defaultSeason: string;
  readOnly?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('admin.import');
  const tShared = useTranslations('admin.shared');
  const [previewState, previewAction] = useActionState(previewImportAction, INITIAL_IMPORT_ACTION_STATE);
  const [commitState, commitAction] = useActionState(commitImportAction, INITIAL_IMPORT_ACTION_STATE);
  const mounted = useSyncExternalStore(SUBSCRIBE_NOOP, GET_CLIENT_MOUNTED, GET_SERVER_MOUNTED);
  const [initialCommitAttempt] = useState(commitState.attemptId);
  const initialDataset = datasets.find((d) => d.type === previewState.values?.datasetType)?.type
    ?? datasets[0]?.type
    ?? 'jra-graded';
  const [datasetType, setDatasetType] = useState<ImportDatasetType>(initialDataset);
  const [season, setSeason] = useState(previewState.values?.season ?? defaultSeason);
  const [retireMissing, setRetireMissing] = useState(previewState.values?.retireMissing ?? false);
  const [overwriteAdminEdits, setOverwriteAdminEdits] = useState(previewState.values?.overwriteAdminEdits ?? false);

  const meta = datasets.find((d) => d.type === datasetType) ?? datasets[0]!;
  const datasetLabel = t(`datasets.${datasetType}` as 'datasets.jra-graded');
  const commitIsLatest = commitState.updatedAt > previewState.updatedAt;
  const activePreview = commitIsLatest ? commitState.preview : previewState.preview;
  const isCommitted = commitIsLatest && commitState.phase === 'committed' && Boolean(commitState.committed);
  const errorMsg = commitIsLatest
    ? (commitState.phase === 'error' ? commitState.message : undefined)
    : (previewState.phase === 'error' ? previewState.message : undefined);
  const retireConfirmError = commitIsLatest ? commitState.fieldErrors?.['import-retire-confirm'] : undefined;
  const previewStatusMessage = !commitIsLatest && previewState.phase === 'previewed'
    ? previewState.message
    : undefined;

  useEffect(() => {
    const targetId = resolveImportFocusTargetId({
      commitIsLatest,
      previewState,
      commitState,
    });
    if (!targetId) return;
    document.getElementById(targetId)?.focus();
  }, [commitIsLatest, commitState, previewState]);

  return (
    <div className="flex flex-col gap-8">
      <ImportStatusRegion
        isCommitted={isCommitted}
        commitMessage={commitState.message}
        previewMessage={previewStatusMessage}
        previewCanCommit={Boolean(activePreview?.canCommit)}
        silenceCommitLive={mounted && isCommitted && commitState.attemptId !== initialCommitAttempt}
      />

      <div
        id="import-action-alert"
        tabIndex={-1}
        role="alert"
        aria-atomic="true"
        className={errorMsg ? 'rounded-[6px] border-2 border-finish bg-surface p-4 text-base font-medium text-finish focus-visible:outline-[3px] focus-visible:outline-ink' : 'sr-only'}
      >
        {errorMsg ?? ''}
      </div>

      <section aria-labelledby="import-step1-heading" className="flex flex-col gap-5 border-t border-rule pt-6">
        <h2 id="import-step1-heading" className="text-[1.4rem] font-semibold text-ink">{t('step1Heading')}</h2>
        <p className="rr-prose text-base text-muted">{t('step1Intro')}</p>

        <form action={previewAction} noValidate className="flex flex-col gap-5">
          <KeepEarlyInput />
          <input type="hidden" name="locale" value={locale} />
          <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-2">
            <Field id="import-dataset" label={t('datasetLabel')} required>
              <select
                id="import-dataset"
                name="datasetType"
                value={datasetType}
                onChange={(e) => setDatasetType(e.target.value as ImportDatasetType)}
                className={`${inputClasses(false)} text-base`}
              >
                {datasets.map((item) => (
                  <option key={item.type} value={item.type}>{t(`datasets.${item.type}` as 'datasets.jra-graded')}</option>
                ))}
              </select>
            </Field>
            <Field
              id="import-season"
              label={t('seasonLabel')}
              hint={meta.requiresSeason ? t('seasonHintRequired') : t('seasonHintOptional')}
              error={previewState.fieldErrors?.['import-season']}
              required={meta.requiresSeason}
            >
              <input
                id="import-season"
                name="season"
                type="text"
                inputMode="numeric"
                required={meta.requiresSeason}
                value={season}
                onChange={(e) => setSeason(e.target.value)}
                aria-invalid={previewState.fieldErrors?.['import-season'] ? true : undefined}
                aria-describedby={fieldDescribedBy('import-season', { hasHint: true, hasError: Boolean(previewState.fieldErrors?.['import-season']) })}
                className={`${inputClasses(Boolean(previewState.fieldErrors?.['import-season']))} max-w-[12rem] text-base tabular-nums`}
              />
            </Field>
          </div>

          {readOnly ? (
            <p className="rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink">
              {tShared('demoReadOnly')}
            </p>
          ) : (
            <>
              <Field id="import-file" label={t('fileLabel')} hint={t('fileHint')} error={previewState.fieldErrors?.['import-file']} required>
                <input
                  id="import-file"
                  name="file"
                  type="file"
                  accept=".csv,text/csv"
                  required
                  aria-invalid={previewState.fieldErrors?.['import-file'] ? true : undefined}
                  aria-describedby={fieldDescribedBy('import-file', { hasHint: true, hasError: Boolean(previewState.fieldErrors?.['import-file']) })}
                  className="flex min-h-[44px] w-full items-center rounded-[6px] border border-field bg-surface px-3 py-2 text-base text-ink file:mr-3 file:min-h-[36px] file:rounded-[4px] file:border file:border-field file:bg-mist file:px-3 file:text-base file:font-medium file:text-ink"
                />
              </Field>

              <div className="flex flex-col gap-3">
                <ContentCheckboxField id="import-retire-missing" name="retireMissing" label={t('retireMissingLabel')} checked={retireMissing} onChange={setRetireMissing} />
                <ContentCheckboxField id="import-overwrite-admin" name="overwriteAdminEdits" label={t('overwriteAdminLabel')} checked={overwriteAdminEdits} onChange={setOverwriteAdminEdits} />
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {readOnly ? null : (
              <SubmitButton label={t('previewButton')} pendingLabel={tShared('working')} variant="primary" />
            )}
            <a href={`/api/admin/import/template?type=${encodeURIComponent(datasetType)}`} className={buttonClasses('quiet')}>
              {t('downloadTemplateButton', { type: datasetLabel })}
            </a>
          </div>
        </form>

        <ImportColumnGuide datasetLabel={datasetLabel} columns={meta.columns} />
        <TemplateLinks datasets={datasets} />
      </section>

      {activePreview && !isCommitted ? (
        <ImportPreviewPanel
          key={activePreview.previewToken ?? 'none'}
          preview={activePreview}
          commitAction={commitAction}
          retireConfirmError={retireConfirmError}
          retireConfirmDefaultValue={commitIsLatest ? commitState.values?.confirmRetireCount : undefined}
        />
      ) : null}
    </div>
  );
}
