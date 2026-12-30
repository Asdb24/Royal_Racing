'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { updatePackageAction } from '@/app/[locale]/admin/_actions/package-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { PackageAdminDetail } from '@/modules/packages';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { formatDiscountPercent } from '@/ui/packages/package-format';
import { AdminStaleBox } from '../admin-stale-box';
import { AdminSubmitButton } from '../admin-submit-button';
import { useAdminFormFocus } from '../use-admin-form-focus';
import type { PackageVenueOption } from './package-create-form';

export function AdminPackageDetailsForm({
  pkg,
  venues,
  readOnly,
  locale,
}: {
  pkg: PackageAdminDetail;
  venues: readonly PackageVenueOption[];
  readOnly: boolean;
  locale: Locale;
}) {
  const t = useTranslations('admin.packages');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(updatePackageAction, INITIAL_ADMIN_ACTION_STATE);
  const summaryRef = useAdminFormFocus(state);
  const isDraft = pkg.status === 'draft';
  const canEditVenue = !readOnly && isDraft && pkg.days.length === 0;
  const version = Math.max(pkg.version, state.version ?? 0);
  const v = state.values ?? {};

  return (
    <section aria-labelledby="pkg-details-heading" className="space-y-4 border-t border-rule pt-8">
      <h2 id="pkg-details-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('sections.details')}
      </h2>

      {readOnly ? (
        <dl className="grid grid-cols-1 gap-4 border-y border-rule py-4 min-[768px]:grid-cols-2">
          <div><dt className="text-base text-muted">{t('fields.nameEn')}</dt><dd className="text-base font-medium text-ink">{pkg.nameEn}</dd></div>
          <div><dt className="text-base text-muted">{t('fields.nameJa')}</dt><dd className="text-base font-medium text-ink">{pkg.nameJa}</dd></div>
          <div><dt className="text-base text-muted">{t('fields.nameVi')}</dt><dd className="text-base font-medium text-ink">{pkg.nameVi}</dd></div>
          <div><dt className="text-base text-muted">{t('fields.discountPercent')}</dt><dd className="text-base font-medium text-ink tabular-nums">{formatDiscountPercent(pkg.discountBps, locale)}%</dd></div>
        </dl>
      ) : (
        <form key={state.attemptId} action={formAction} noValidate className="max-w-[760px] space-y-5">
          <KeepEarlyInput />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="packageId" value={String(pkg.id)} />
          <input type="hidden" name="version" value={String(version)} />

          <FormErrorSummary
            title={tShared('errorSummaryTitle')}
            errors={state.errors}
            summaryRef={summaryRef}
            fieldLabels={{
              'pkg-discount': t('fields.discountPercent'),
              'pkg-venue': t('fields.venue'),
              'pkg-name-en': t('fields.nameEn'),
              'pkg-name-ja': t('fields.nameJa'),
              'pkg-name-vi': t('fields.nameVi'),
            }}
          />
          <FormStatusBanner message={state.status === 'success' ? state.message : undefined} attemptId={state.attemptId} />
          {state.stale ? (
            <AdminStaleBox
              heading={tShared('staleHeading')}
              body={tShared('staleBody')}
              reloadHref={localizedPath(locale, `/admin/packages/${pkg.slug}`)}
              reloadLabel={tShared('reloadPage')}
            />
          ) : null}

          <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-2">
            {canEditVenue ? (
              <Field id="pkg-venue" label={t('fields.venue')} error={state.fieldErrors['pkg-venue']}>
                <select id="pkg-venue" name="venueId" defaultValue={v.venueId ?? String(pkg.venueId)} className={inputClasses(Boolean(state.fieldErrors['pkg-venue']))}>
                  {venues.map((venue) => (
                    <option key={venue.id} value={String(venue.id)}>
                      {locale === 'ja' ? (venue.nameJa ?? venue.nameEn) : venue.nameEn}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            <Field id="pkg-discount" label={t('fields.discountPercent')} hint={isDraft ? t('hints.discountPercent') : t('daysLockedNote')} error={state.fieldErrors['pkg-discount']}>
              <input
                id="pkg-discount"
                name="discountPercent"
                type="number"
                min={0}
                max={50}
                step={0.01}
                disabled={!isDraft}
                defaultValue={v.discountPercent ?? String(pkg.discountBps / 100)}
                aria-invalid={Boolean(state.fieldErrors['pkg-discount']) || undefined}
                aria-describedby={fieldDescribedBy('pkg-discount', { hasHint: true, hasError: Boolean(state.fieldErrors['pkg-discount']) })}
                className={`${inputClasses(Boolean(state.fieldErrors['pkg-discount']))} tabular-nums`}
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-3">
            <Field id="pkg-name-en" label={t('fields.nameEn')} error={state.fieldErrors['pkg-name-en']} required>
              <input
                id="pkg-name-en"
                name="nameEn"
                type="text"
                required
                defaultValue={v.nameEn ?? pkg.nameEn}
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
                defaultValue={v.nameJa ?? pkg.nameJa}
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
                defaultValue={v.nameVi ?? pkg.nameVi}
                aria-invalid={Boolean(state.fieldErrors['pkg-name-vi']) || undefined}
                aria-describedby={fieldDescribedBy('pkg-name-vi', { hasError: Boolean(state.fieldErrors['pkg-name-vi']) })}
                className={inputClasses(Boolean(state.fieldErrors['pkg-name-vi']))}
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-3">
            <Field id="pkg-desc-en" label={t('fields.descriptionEn')}>
              <textarea id="pkg-desc-en" name="descriptionEn" rows={2} defaultValue={v.descriptionEn ?? pkg.descriptionEn} className={inputClasses(false)} />
            </Field>
            <Field id="pkg-desc-ja" label={t('fields.descriptionJa')}>
              <textarea id="pkg-desc-ja" name="descriptionJa" rows={2} defaultValue={v.descriptionJa ?? pkg.descriptionJa} className={inputClasses(false)} />
            </Field>
            <Field id="pkg-desc-vi" label={t('fields.descriptionVi')}>
              <textarea id="pkg-desc-vi" name="descriptionVi" rows={2} defaultValue={v.descriptionVi ?? pkg.descriptionVi} className={inputClasses(false)} />
            </Field>
          </div>

          <AdminSubmitButton label={t('detailsSaveButton')} pendingLabel={tShared('working')} />
        </form>
      )}
    </section>
  );
}
