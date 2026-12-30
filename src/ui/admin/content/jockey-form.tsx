'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { createJockeyAction, updateJockeyAction } from '@/app/[locale]/admin/_actions/content-catalog-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { AdminJockeyRow } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { useAdminFormFocus } from '../use-admin-form-focus';
import { ContentSelectInput, ContentTextareaInput, ContentTextInput } from './content-fields';
import { StaleConflictBox } from './stale-conflict-box';

function initJockeyValues(initial?: AdminJockeyRow): Record<string, string> {
  return {
    slug: initial?.slug ?? '', name: initial?.name ?? '', name_ja: initial?.nameJa ?? '',
    country: initial?.country ?? 'JP', note_en: initial?.noteEn ?? '',
    note_ja: initial?.noteJa ?? '', note_vi: initial?.noteVi ?? '',
    source_url: initial?.sourceUrl ?? '',
  };
}

export function JockeyForm({ initial, readOnly = false }: { initial?: AdminJockeyRow; readOnly?: boolean }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.content');
  const tShared = useTranslations('admin.shared');
  const isEdit = Boolean(initial);
  const action = isEdit ? updateJockeyAction : createJockeyAction;
  const [state, formAction] = useActionState(action, INITIAL_ADMIN_ACTION_STATE);
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initJockeyValues(initial), ...(state.values ?? {}) }));
  const summaryRef = useAdminFormFocus(state);
  const version = Math.max(initial?.version ?? 1, state.version ?? 0);
  const set = (k: string) => (v: string) => setValues((p) => ({ ...p, [k]: v }));

  return (
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      {initial ? <input type="hidden" name="id" value={String(initial.id)} /> : null}
      {initial ? <input type="hidden" name="version" value={String(version)} /> : null}
      <FormErrorSummary title={tShared('errorSummaryTitle')} errors={state.errors} summaryRef={summaryRef} />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />
      {state.status === 'success' && !isEdit && state.createdSlug ? (
        <div><Link href={`/admin/jockeys/${state.createdSlug}`} className={buttonClasses('quiet')}>{t('openCreatedLink')}</Link></div>
      ) : null}
      {state.stale && initial ? (
        <StaleConflictBox latestValues={state.latestValues} reloadHref={localizedPath(locale, `/admin/jockeys/${initial.slug}`)} />
      ) : null}
      {readOnly ? null : <p className="text-base text-muted">{tShared('requiredHint')}</p>}
      <fieldset disabled={readOnly} className="contents">
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-2">
        <ContentTextInput id="jockey-slug" name="slug" label={t('fields.slug')} value={values.slug ?? ''} onChange={set('slug')} error={state.fieldErrors['jockey-slug']} hint={isEdit ? t('hints.slugImmutable') : t('hints.slugJockey')} required readOnly={isEdit} />
        <ContentTextInput id="jockey-name" name="name" label={t('fields.name')} value={values.name ?? ''} onChange={set('name')} error={state.fieldErrors['jockey-name']} required />
        <ContentTextInput id="jockey-name_ja" name="name_ja" label={t('fields.name_ja')} value={values.name_ja ?? ''} onChange={set('name_ja')} error={state.fieldErrors['jockey-name_ja']} />
        <ContentSelectInput id="jockey-country" name="country" label={t('fields.country')} value={values.country ?? 'JP'} onChange={set('country')} options={[{ value: 'JP', label: t('options.country.JP') }, { value: 'US', label: t('options.country.US') }]} error={state.fieldErrors['jockey-country']} required />
      </div>
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-3">
        <ContentTextareaInput id="jockey-note_en" name="note_en" label={t('fields.note_en')} value={values.note_en ?? ''} onChange={set('note_en')} error={state.fieldErrors['jockey-note_en']} required rows={3} />
        <ContentTextareaInput id="jockey-note_ja" name="note_ja" label={t('fields.note_ja')} value={values.note_ja ?? ''} onChange={set('note_ja')} error={state.fieldErrors['jockey-note_ja']} required rows={3} />
        <ContentTextareaInput id="jockey-note_vi" name="note_vi" label={t('fields.note_vi')} value={values.note_vi ?? ''} onChange={set('note_vi')} error={state.fieldErrors['jockey-note_vi']} required rows={3} />
      </div>
      <ContentTextInput id="jockey-source_url" name="source_url" label={t('fields.source_url')} value={values.source_url ?? ''} onChange={set('source_url')} error={state.fieldErrors['jockey-source_url']} hint={t('hints.sourceUrl')} type="url" inputMode="url" required />
      </fieldset>
      <div className="pt-2">
        {readOnly ? (
          <p className="rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink">{tShared('demoReadOnly')}</p>
        ) : (
          <SubmitButton label={isEdit ? t('saveJockeyButton') : t('createJockeyButton')} pendingLabel={tShared('working')} />
        )}
      </div>
    </form>
  );
}
