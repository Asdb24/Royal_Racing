'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { createHorseAction, updateHorseAction } from '@/app/[locale]/admin/_actions/content-catalog-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { AdminHorseRow } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { useAdminFormFocus } from '../use-admin-form-focus';
import { ContentCheckboxField, ContentSelectInput, ContentTextInput } from './content-fields';
import { StaleConflictBox } from './stale-conflict-box';

function initHorseValues(initial?: AdminHorseRow): Record<string, string> {
  return {
    slug: initial?.slug ?? '', name: initial?.name ?? '', name_ja: initial?.nameJa ?? '',
    country: initial?.country ?? 'JP', foaled_year: initial ? String(initial.foaledYear) : '',
    sex: initial?.sex ?? 'horse', starts: initial ? String(initial.starts) : '0',
    wins: initial ? String(initial.wins) : '0', record_as_of: initial?.recordAsOf ?? '',
    active: initial?.active ? 'true' : 'false', legend: initial?.legend ? 'true' : 'false',
    silk_pattern: initial?.silkPattern ?? 'chevron', silk_color_a: initial?.silkColorA ?? '#14553A',
    silk_color_b: initial?.silkColorB ?? '#FFFFFF', source_url: initial?.sourceUrl ?? '',
  };
}

export function HorseForm({ initial, readOnly = false }: { initial?: AdminHorseRow; readOnly?: boolean }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.content');
  const tShared = useTranslations('admin.shared');
  const isEdit = Boolean(initial);
  const action = isEdit ? updateHorseAction : createHorseAction;
  const [state, formAction] = useActionState(action, INITIAL_ADMIN_ACTION_STATE);
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initHorseValues(initial), ...(state.values ?? {}) }));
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
        <div><Link href={`/admin/horses/${state.createdSlug}`} className={buttonClasses('quiet')}>{t('openCreatedLink')}</Link></div>
      ) : null}
      {state.stale && initial ? (
        <StaleConflictBox latestValues={state.latestValues} reloadHref={localizedPath(locale, `/admin/horses/${initial.slug}`)} />
      ) : null}
      {readOnly ? null : <p className="text-base text-muted">{tShared('requiredHint')}</p>}
      <fieldset disabled={readOnly} className="contents">
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-2">
        <ContentTextInput id="horse-slug" name="slug" label={t('fields.slug')} value={values.slug ?? ''} onChange={set('slug')} error={state.fieldErrors['horse-slug']} hint={isEdit ? t('hints.slugImmutable') : t('hints.slugHorse')} required readOnly={isEdit} />
        <ContentTextInput id="horse-name" name="name" label={t('fields.name')} value={values.name ?? ''} onChange={set('name')} error={state.fieldErrors['horse-name']} required />
        <ContentTextInput id="horse-name_ja" name="name_ja" label={t('fields.name_ja')} value={values.name_ja ?? ''} onChange={set('name_ja')} error={state.fieldErrors['horse-name_ja']} />
        <ContentSelectInput id="horse-country" name="country" label={t('fields.country')} value={values.country ?? 'JP'} onChange={set('country')} options={[{ value: 'JP', label: t('options.country.JP') }, { value: 'US', label: t('options.country.US') }]} error={state.fieldErrors['horse-country']} required />
        <ContentTextInput id="horse-foaled_year" name="foaled_year" label={t('fields.foaled_year')} value={values.foaled_year ?? ''} onChange={set('foaled_year')} error={state.fieldErrors['horse-foaled_year']} inputMode="numeric" required />
        <ContentSelectInput id="horse-sex" name="sex" label={t('fields.sex')} value={values.sex ?? 'horse'} onChange={set('sex')} options={(['horse', 'mare', 'gelding'] as const).map((s) => ({ value: s, label: t(`options.sex.${s}`) }))} error={state.fieldErrors['horse-sex']} required />
        <ContentTextInput id="horse-starts" name="starts" label={t('fields.starts')} value={values.starts ?? ''} onChange={set('starts')} error={state.fieldErrors['horse-starts']} inputMode="numeric" required />
        <ContentTextInput id="horse-wins" name="wins" label={t('fields.wins')} value={values.wins ?? ''} onChange={set('wins')} error={state.fieldErrors['horse-wins']} inputMode="numeric" required />
        <ContentTextInput id="horse-record_as_of" name="record_as_of" label={t('fields.record_as_of')} value={values.record_as_of ?? ''} onChange={set('record_as_of')} error={state.fieldErrors['horse-record_as_of']} hint={t('hints.date')} />
        <ContentSelectInput id="horse-silk_pattern" name="silk_pattern" label={t('fields.silk_pattern')} value={values.silk_pattern ?? 'chevron'} onChange={set('silk_pattern')} options={(['chevron', 'hoop', 'diamond', 'spot'] as const).map((s) => ({ value: s, label: t(`options.silk.${s}`) }))} error={state.fieldErrors['horse-silk_pattern']} required />
        <ContentTextInput id="horse-silk_color_a" name="silk_color_a" label={t('fields.silk_color_a')} value={values.silk_color_a ?? ''} onChange={set('silk_color_a')} error={state.fieldErrors['horse-silk_color_a']} hint={t('hints.hex')} required />
        <ContentTextInput id="horse-silk_color_b" name="silk_color_b" label={t('fields.silk_color_b')} value={values.silk_color_b ?? ''} onChange={set('silk_color_b')} error={state.fieldErrors['horse-silk_color_b']} hint={t('hints.hex')} required />
      </div>
      <div className="grid grid-cols-1 gap-4 min-[768px]:max-w-xl min-[768px]:grid-cols-2">
        <ContentCheckboxField id="horse-active" name="active" label={t('fields.active')} checked={values.active === 'true'} onChange={(next) => set('active')(next ? 'true' : 'false')} />
        <ContentCheckboxField id="horse-legend" name="legend" label={t('fields.legend')} checked={values.legend === 'true'} onChange={(next) => set('legend')(next ? 'true' : 'false')} />
      </div>
      <ContentTextInput id="horse-source_url" name="source_url" label={t('fields.source_url')} value={values.source_url ?? ''} onChange={set('source_url')} error={state.fieldErrors['horse-source_url']} hint={t('hints.sourceUrl')} type="url" inputMode="url" required />
      </fieldset>
      <div className="pt-2">
        {readOnly ? (
          <p className="rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink">{tShared('demoReadOnly')}</p>
        ) : (
          <SubmitButton label={isEdit ? t('saveHorseButton') : t('createHorseButton')} pendingLabel={tShared('working')} />
        )}
      </div>
    </form>
  );
}
