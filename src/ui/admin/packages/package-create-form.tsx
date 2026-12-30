'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { createPackageAction } from '@/app/[locale]/admin/_actions/package-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { AdminSubmitButton } from '../admin-submit-button';
import { useAdminFormFocus } from '../use-admin-form-focus';

export interface PackageVenueOption {
  id: number;
  nameEn: string;
  nameJa: string | null;
}

export function AdminPackageCreateForm({
  venues,
  locale,
}: {
  venues: readonly PackageVenueOption[];
  locale: Locale;
}) {
  const t = useTranslations('admin.packages');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(createPackageAction, INITIAL_ADMIN_ACTION_STATE);
  const summaryRef = useAdminFormFocus(state);
  const v = state.values ?? {};

  return (
    <form key={state.attemptId} action={formAction} noValidate className="max-w-[760px] space-y-6">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{
          'pkg-slug': t('fields.slug'),
          'pkg-venue': t('fields.venue'),
          'pkg-discount': t('fields.discountPercent'),
          'pkg-name-en': t('fields.nameEn'),
          'pkg-name-ja': t('fields.nameJa'),
          'pkg-name-vi': t('fields.nameVi'),
        }}
      />
      <FormStatusBanner
        message={state.status === 'success' ? state.message : undefined}
        attemptId={state.attemptId}
      />

      {state.status === 'success' && state.createdSlug ? (
        <Link href={`/admin/packages/${state.createdSlug}`} className={buttonClasses('primary')}>
          {t('createdLink')}
        </Link>
      ) : null}

      <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-2">
        <Field id="pkg-venue" label={t('fields.venue')} error={state.fieldErrors['pkg-venue']} required>
          <select id="pkg-venue" name="venueId" defaultValue={v.venueId ?? String(venues[0]?.id ?? '')} className={inputClasses(Boolean(state.fieldErrors['pkg-venue']))}>
            {venues.map((venue) => (
              <option key={venue.id} value={String(venue.id)}>
                {locale === 'ja' ? (venue.nameJa ?? venue.nameEn) : venue.nameEn}
              </option>
            ))}
          </select>
        </Field>
        <Field id="pkg-slug" label={t('fields.slug')} hint={t('hints.slug')} error={state.fieldErrors['pkg-slug']} required>
          <input
            id="pkg-slug"
            name="slug"
            type="text"
            required
            defaultValue={v.slug ?? ''}
            aria-invalid={Boolean(state.fieldErrors['pkg-slug']) || undefined}
            aria-describedby={fieldDescribedBy('pkg-slug', { hasHint: true, hasError: Boolean(state.fieldErrors['pkg-slug']) })}
            className={inputClasses(Boolean(state.fieldErrors['pkg-slug']))}
          />
        </Field>
      </div>

      <Field id="pkg-discount" label={t('fields.discountPercent')} hint={t('hints.discountPercent')} error={state.fieldErrors['pkg-discount']} required>
        <input
          id="pkg-discount"
          name="discountPercent"
          type="number"
          min={0}
          max={50}
          step={0.01}
          inputMode="decimal"
          required
          defaultValue={v.discountPercent ?? '10'}
          aria-invalid={Boolean(state.fieldErrors['pkg-discount']) || undefined}
          aria-describedby={fieldDescribedBy('pkg-discount', { hasHint: true, hasError: Boolean(state.fieldErrors['pkg-discount']) })}
          className={`${inputClasses(Boolean(state.fieldErrors['pkg-discount']))} max-w-[240px] tabular-nums`}
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-3">
        <Field id="pkg-name-en" label={t('fields.nameEn')} error={state.fieldErrors['pkg-name-en']} required>
          <input
            id="pkg-name-en"
            name="nameEn"
            type="text"
            required
            defaultValue={v.nameEn ?? ''}
            aria-invalid={Boolean(state.fieldErrors['pkg-name-en']) || undefined}
            aria-describedby={fieldDescribedBy('pkg-name-en', { hasError: Boolean(state.fieldErrors['pkg-name-en']) })}
            className={inputClasses(Boolean(state.fieldErrors['pkg-name-en']))}
          />
        </Field>
        <Field id="pkg-name-ja" label={t('fields.nameJa')} error={state.fieldErrors['pkg-name-ja']} required>
          <input
            id="pkg-name-ja"
            name="nameJa"
            type="text"
            required
            defaultValue={v.nameJa ?? ''}
            aria-invalid={Boolean(state.fieldErrors['pkg-name-ja']) || undefined}
            aria-describedby={fieldDescribedBy('pkg-name-ja', { hasError: Boolean(state.fieldErrors['pkg-name-ja']) })}
            className={inputClasses(Boolean(state.fieldErrors['pkg-name-ja']))}
          />
        </Field>
        <Field id="pkg-name-vi" label={t('fields.nameVi')} error={state.fieldErrors['pkg-name-vi']} required>
          <input
            id="pkg-name-vi"
            name="nameVi"
            type="text"
            required
            defaultValue={v.nameVi ?? ''}
            aria-invalid={Boolean(state.fieldErrors['pkg-name-vi']) || undefined}
            aria-describedby={fieldDescribedBy('pkg-name-vi', { hasError: Boolean(state.fieldErrors['pkg-name-vi']) })}
            className={inputClasses(Boolean(state.fieldErrors['pkg-name-vi']))}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-3">
        <Field id="pkg-desc-en" label={t('fields.descriptionEn')}>
          <textarea id="pkg-desc-en" name="descriptionEn" rows={2} defaultValue={v.descriptionEn ?? ''} className={inputClasses(false)} />
        </Field>
        <Field id="pkg-desc-ja" label={t('fields.descriptionJa')}>
          <textarea id="pkg-desc-ja" name="descriptionJa" rows={2} defaultValue={v.descriptionJa ?? ''} className={inputClasses(false)} />
        </Field>
        <Field id="pkg-desc-vi" label={t('fields.descriptionVi')}>
          <textarea id="pkg-desc-vi" name="descriptionVi" rows={2} defaultValue={v.descriptionVi ?? ''} className={inputClasses(false)} />
        </Field>
      </div>

      <AdminSubmitButton label={t('createSubmit')} pendingLabel={tShared('working')} />
    </form>
  );
}
