'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { createVenueEventAction, updateVenueEventAction } from '@/app/[locale]/admin/_actions/content-venue-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { AdminVenueEventRow } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { useAdminFormFocus } from '../use-admin-form-focus';
import { ContentCheckboxField, ContentSelectInput, ContentTextareaInput, ContentTextInput } from './content-fields';
import { StaleConflictBox } from './stale-conflict-box';

function initEventValues(initial?: AdminVenueEventRow): Record<string, string> {
  return {
    year: initial ? String(initial.year) : '', on_date: initial?.onDate ?? '', kind: initial?.kind ?? 'founding',
    title_en: initial?.titleEn ?? '', title_ja: initial?.titleJa ?? '', title_vi: initial?.titleVi ?? '',
    summary_en: initial?.summaryEn ?? '', summary_ja: initial?.summaryJa ?? '', summary_vi: initial?.summaryVi ?? '',
    body_en: initial?.bodyEn ?? '', body_ja: initial?.bodyJa ?? '', body_vi: initial?.bodyVi ?? '',
    featured: initial?.featured ? 'true' : 'false', horse_slugs: initial ? initial.horseSlugs.join(';') : '',
    source_url: initial?.sourceUrl ?? '',
  };
}

export function VenueEventForm({ venueSlug, initial, readOnly = false }: { venueSlug: string; initial?: AdminVenueEventRow; readOnly?: boolean }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.content');
  const tShared = useTranslations('admin.shared');
  const isEdit = Boolean(initial);
  const action = isEdit ? updateVenueEventAction : createVenueEventAction;
  const [state, formAction] = useActionState(action, INITIAL_ADMIN_ACTION_STATE);
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initEventValues(initial), ...(state.values ?? {}) }));
  const summaryRef = useAdminFormFocus(state);
  const version = Math.max(initial?.version ?? 1, state.version ?? 0);
  const set = (k: string) => (v: string) => setValues((p) => ({ ...p, [k]: v }));

  return (
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="venueSlug" value={venueSlug} />
      {initial ? <input type="hidden" name="eventId" value={String(initial.id)} /> : null}
      {initial ? <input type="hidden" name="version" value={String(version)} /> : null}
      <FormErrorSummary title={tShared('errorSummaryTitle')} errors={state.errors} summaryRef={summaryRef} />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />
      {state.status === 'success' && !isEdit && state.createdSlug ? (
        <div><Link href={`/admin/venues/${venueSlug}/events/${state.createdSlug}`} className={buttonClasses('quiet')}>{t('openCreatedLink')}</Link></div>
      ) : null}
      {state.stale && initial ? (
        <StaleConflictBox latestValues={state.latestValues} reloadHref={localizedPath(locale, `/admin/venues/${venueSlug}/events/${initial.id}`)} />
      ) : null}
      {readOnly ? null : <p className="text-base text-muted">{tShared('requiredHint')}</p>}
      <fieldset disabled={readOnly} className="contents">
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-3">
        <ContentTextInput id="event-year" name="year" label={t('fields.year')} value={values.year ?? ''} onChange={set('year')} error={state.fieldErrors['event-year']} inputMode="numeric" required />
        <ContentTextInput id="event-on_date" name="on_date" label={t('fields.on_date')} value={values.on_date ?? ''} onChange={set('on_date')} error={state.fieldErrors['event-on_date']} hint={t('hints.date')} />
        <ContentSelectInput id="event-kind" name="kind" label={t('fields.kind')} value={values.kind ?? 'founding'} onChange={set('kind')} options={(['founding', 'record', 'victory', 'shock', 'building'] as const).map((k) => ({ value: k, label: t(`options.eventKind.${k}`) }))} error={state.fieldErrors['event-kind']} required />
      </div>
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-3">
        <ContentTextInput id="event-title_en" name="title_en" label={t('fields.title_en')} value={values.title_en ?? ''} onChange={set('title_en')} error={state.fieldErrors['event-title_en']} required />
        <ContentTextInput id="event-title_ja" name="title_ja" label={t('fields.title_ja')} value={values.title_ja ?? ''} onChange={set('title_ja')} error={state.fieldErrors['event-title_ja']} required />
        <ContentTextInput id="event-title_vi" name="title_vi" label={t('fields.title_vi')} value={values.title_vi ?? ''} onChange={set('title_vi')} error={state.fieldErrors['event-title_vi']} required />
      </div>
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-3">
        <ContentTextareaInput id="event-summary_en" name="summary_en" label={t('fields.summary_en')} value={values.summary_en ?? ''} onChange={set('summary_en')} error={state.fieldErrors['event-summary_en']} required rows={2} />
        <ContentTextareaInput id="event-summary_ja" name="summary_ja" label={t('fields.summary_ja')} value={values.summary_ja ?? ''} onChange={set('summary_ja')} error={state.fieldErrors['event-summary_ja']} required rows={2} />
        <ContentTextareaInput id="event-summary_vi" name="summary_vi" label={t('fields.summary_vi')} value={values.summary_vi ?? ''} onChange={set('summary_vi')} error={state.fieldErrors['event-summary_vi']} required rows={2} />
      </div>
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-3">
        <ContentTextareaInput id="event-body_en" name="body_en" label={t('fields.body_en')} value={values.body_en ?? ''} onChange={set('body_en')} error={state.fieldErrors['event-body_en']} required rows={4} />
        <ContentTextareaInput id="event-body_ja" name="body_ja" label={t('fields.body_ja')} value={values.body_ja ?? ''} onChange={set('body_ja')} error={state.fieldErrors['event-body_ja']} required rows={4} />
        <ContentTextareaInput id="event-body_vi" name="body_vi" label={t('fields.body_vi')} value={values.body_vi ?? ''} onChange={set('body_vi')} error={state.fieldErrors['event-body_vi']} required rows={4} />
      </div>
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-2">
        <ContentTextInput id="event-horse_slugs" name="horse_slugs" label={t('fields.horse_slugs')} value={values.horse_slugs ?? ''} onChange={set('horse_slugs')} error={state.fieldErrors['event-horse_slugs']} hint={t('hints.horseSlugs')} />
        <ContentTextInput id="event-source_url" name="source_url" label={t('fields.source_url')} value={values.source_url ?? ''} onChange={set('source_url')} error={state.fieldErrors['event-source_url']} hint={t('hints.sourceUrl')} type="url" inputMode="url" required />
      </div>
      <div className="max-w-sm">
        <ContentCheckboxField id="event-featured" name="featured" label={t('fields.featured')} checked={values.featured === 'true'} onChange={(next) => set('featured')(next ? 'true' : 'false')} />
      </div>
      </fieldset>
      <div className="pt-2">
        {readOnly ? (
          <p className="rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink">{tShared('demoReadOnly')}</p>
        ) : (
          <SubmitButton label={isEdit ? t('saveEventButton') : t('createEventButton')} pendingLabel={tShared('working')} />
        )}
      </div>
    </form>
  );
}
