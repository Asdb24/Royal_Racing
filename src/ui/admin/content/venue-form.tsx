'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { createVenueAction, updateVenueAction } from '@/app/[locale]/admin/_actions/content-venue-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { AdminVenueRow } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { useAdminFormFocus } from '../use-admin-form-focus';
import { ContentSelectInput, ContentTextInput } from './content-fields';
import { StaleConflictBox } from './stale-conflict-box';

const SURFACES = ['dirt', 'turf', 'synthetic'] as const;
const DISCIPLINES = ['gallop', 'harness', 'banei'] as const;

function initVenueValues(initial?: AdminVenueRow): Record<string, string> {
  return {
    slug: initial?.slug ?? '', name_en: initial?.nameEn ?? '', name_ja: initial?.nameJa ?? '',
    country: initial?.country ?? 'JP', region: initial?.region ?? '', timezone: initial?.timezone ?? 'Asia/Tokyo',
    lat: initial ? String(initial.lat) : '', lng: initial ? String(initial.lng) : '',
    surface: initial ? initial.surface.join(';') : 'turf', direction: initial?.direction ?? 'left',
    discipline: initial ? initial.disciplines.join(';') : 'gallop', organiser: initial?.organiser ?? 'JRA',
    status: initial?.status ?? 'active', circumference_m: initial?.circumferenceM ? String(initial.circumferenceM) : '',
    source_url: initial?.sourceUrl ?? '',
  };
}

function MultiCheckGroup({
  legend,
  name,
  options,
  selectedValue,
  onToggle,
  error,
  labelFn,
}: {
  legend: string;
  name: string;
  options: readonly string[];
  selectedValue: string;
  onToggle: (opt: string) => void;
  error?: string;
  labelFn: (opt: string) => string;
}) {
  const selected = new Set(selectedValue.split(';').filter(Boolean));
  return (
    <fieldset
      id={`venue-${name}`}
      tabIndex={-1}
      aria-describedby={error ? `venue-${name}-error` : undefined}
      className="flex flex-col gap-2 focus-visible:outline-[3px] focus-visible:outline-ink"
    >
      <legend className="mb-2 text-base font-medium text-ink">
        {legend}
        <span aria-hidden="true" className="ml-1 text-finish">*</span>
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => (
          <label
            key={opt}
            htmlFor={`venue-${name}-${opt}`}
            className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[6px] bg-surface px-3 text-base text-ink has-[:disabled]:cursor-not-allowed has-[:disabled]:bg-mist has-[:disabled]:text-muted ${error ? 'border-2 border-finish' : 'border border-field'}`}
          >
            <input
              id={`venue-${name}-${opt}`}
              name={name}
              type="checkbox"
              value={opt}
              checked={selected.has(opt)}
              aria-invalid={error ? true : undefined}
              onChange={() => onToggle(opt)}
              className="h-5 w-5 shrink-0 accent-turf"
            />
            <span>{labelFn(opt)}</span>
          </label>
        ))}
      </div>
      {error ? (
        <p id={`venue-${name}-error`} className="mt-0.5 flex items-start gap-1.5 text-sm font-medium text-finish">
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="mt-[0.18em] h-4 w-4 shrink-0 fill-none stroke-current"
            strokeWidth="1.75"
          >
            <path d="M8 2 1.5 13.5h13L8 2Z" strokeLinejoin="round" />
            <path d="M8 6v4" strokeLinecap="round" />
            <circle cx="8" cy="11.7" r="0.6" className="fill-current stroke-none" />
          </svg>
          <span>{error}</span>
        </p>
      ) : null}
    </fieldset>
  );
}

export function VenueForm({
  initial,
  timezones = [],
  readOnly = false,
}: {
  initial?: AdminVenueRow;
  timezones?: readonly string[];
  readOnly?: boolean;
}) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.content');
  const tShared = useTranslations('admin.shared');
  const isEdit = Boolean(initial);
  const action = isEdit ? updateVenueAction : createVenueAction;
  const [state, formAction] = useActionState(action, INITIAL_ADMIN_ACTION_STATE);
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initVenueValues(initial), ...(state.values ?? {}) }));
  const summaryRef = useAdminFormFocus(state);
  const version = Math.max(initial?.version ?? 1, state.version ?? 0);
  const set = (k: string) => (v: string) => setValues((p) => ({ ...p, [k]: v }));
  const toggleMulti = (k: string) => (opt: string) => setValues((p) => {
    const cur = new Set((p[k] ?? '').split(';').filter(Boolean));
    if (cur.has(opt)) cur.delete(opt);
    else cur.add(opt);
    return { ...p, [k]: [...cur].join(';') };
  });

  return (
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      {initial ? <input type="hidden" name="id" value={String(initial.id)} /> : null}
      {initial ? <input type="hidden" name="version" value={String(version)} /> : null}
      <FormErrorSummary title={tShared('errorSummaryTitle')} errors={state.errors} summaryRef={summaryRef} />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />
      {state.status === 'success' && !isEdit && state.createdSlug ? (
        <div><Link href={`/admin/venues/${state.createdSlug}`} className={buttonClasses('quiet')}>{t('openCreatedLink')}</Link></div>
      ) : null}
      {state.stale && initial ? (
        <StaleConflictBox latestValues={state.latestValues} reloadHref={localizedPath(locale, `/admin/venues/${initial.slug}`)} />
      ) : null}
      {readOnly ? null : <p className="text-base text-muted">{tShared('requiredHint')}</p>}
      <fieldset disabled={readOnly} className="contents">
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-2">
        <ContentTextInput id="venue-slug" name="slug" label={t('fields.slug')} value={values.slug ?? ''} onChange={set('slug')} error={state.fieldErrors['venue-slug']} hint={isEdit ? t('hints.slugImmutable') : t('hints.slugVenue')} required readOnly={isEdit} />
        <ContentTextInput id="venue-name_en" name="name_en" label={t('fields.name_en')} value={values.name_en ?? ''} onChange={set('name_en')} error={state.fieldErrors['venue-name_en']} required />
        <ContentTextInput id="venue-name_ja" name="name_ja" label={t('fields.name_ja')} value={values.name_ja ?? ''} onChange={set('name_ja')} error={state.fieldErrors['venue-name_ja']} />
        <ContentSelectInput id="venue-country" name="country" label={t('fields.country')} value={values.country ?? 'JP'} onChange={set('country')} options={[{ value: 'JP', label: t('options.country.JP') }, { value: 'US', label: t('options.country.US') }]} error={state.fieldErrors['venue-country']} required />
        <ContentTextInput id="venue-region" name="region" label={t('fields.region')} value={values.region ?? ''} onChange={set('region')} error={state.fieldErrors['venue-region']} required />
        <div>
          <ContentTextInput id="venue-timezone" name="timezone" label={t('fields.timezone')} value={values.timezone ?? ''} onChange={set('timezone')} error={state.fieldErrors['venue-timezone']} hint={t('hints.timezone')} list="venue-timezone-list" required />
          <datalist id="venue-timezone-list">
            {timezones.map((tz) => (
              <option key={tz} value={tz} />
            ))}
          </datalist>
        </div>
        <ContentTextInput id="venue-lat" name="lat" label={t('fields.lat')} value={values.lat ?? ''} onChange={set('lat')} error={state.fieldErrors['venue-lat']} inputMode="decimal" required />
        <ContentTextInput id="venue-lng" name="lng" label={t('fields.lng')} value={values.lng ?? ''} onChange={set('lng')} error={state.fieldErrors['venue-lng']} inputMode="decimal" required />
        <ContentSelectInput id="venue-direction" name="direction" label={t('fields.direction')} value={values.direction ?? 'left'} onChange={set('direction')} options={[{ value: 'left', label: t('options.direction.left') }, { value: 'right', label: t('options.direction.right') }, { value: 'straight', label: t('options.direction.straight') }]} error={state.fieldErrors['venue-direction']} required />
        <ContentSelectInput id="venue-organiser" name="organiser" label={t('fields.organiser')} value={values.organiser ?? 'JRA'} onChange={set('organiser')} options={(['JRA', 'NAR', 'US'] as const).map((o) => ({ value: o, label: t(`options.organiser.${o}`) }))} error={state.fieldErrors['venue-organiser']} required />
        <ContentSelectInput id="venue-status" name="status" label={t('fields.status')} value={values.status ?? 'active'} onChange={set('status')} options={[{ value: 'active', label: t('options.venueStatus.active') }, { value: 'seasonal', label: t('options.venueStatus.seasonal') }, { value: 'suspended', label: t('options.venueStatus.suspended') }, { value: 'closed', label: t('options.venueStatus.closed') }]} error={state.fieldErrors['venue-status']} required />
        <ContentTextInput id="venue-circumference_m" name="circumference_m" label={t('fields.circumference_m')} value={values.circumference_m ?? ''} onChange={set('circumference_m')} error={state.fieldErrors['venue-circumference_m']} inputMode="numeric" />
      </div>
      <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-2">
        <MultiCheckGroup legend={t('fields.surface')} name="surface" options={SURFACES} selectedValue={values.surface ?? ''} onToggle={toggleMulti('surface')} error={state.fieldErrors['venue-surface']} labelFn={(o) => t(`options.surface.${o}` as 'options.surface.turf')} />
        <MultiCheckGroup legend={t('fields.discipline')} name="discipline" options={DISCIPLINES} selectedValue={values.discipline ?? ''} onToggle={toggleMulti('discipline')} error={state.fieldErrors['venue-discipline']} labelFn={(o) => t(`options.discipline.${o}` as 'options.discipline.gallop')} />
      </div>
      <ContentTextInput id="venue-source_url" name="source_url" label={t('fields.source_url')} value={values.source_url ?? ''} onChange={set('source_url')} error={state.fieldErrors['venue-source_url']} hint={t('hints.sourceUrl')} type="url" inputMode="url" required />
      </fieldset>
      <div className="pt-2">
        {readOnly ? (
          <p className="rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink">{tShared('demoReadOnly')}</p>
        ) : (
          <SubmitButton label={isEdit ? t('saveVenueButton') : t('createVenueButton')} pendingLabel={tShared('working')} />
        )}
      </div>
    </form>
  );
}
