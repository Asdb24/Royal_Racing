'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { setPackageDaysAction } from '@/app/[locale]/admin/_actions/package-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import type { PackageAdminDetail } from '@/modules/packages';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { AdminStaleBox } from '../admin-stale-box';
import { AdminSubmitButton } from '../admin-submit-button';
import { useAdminFormFocus } from '../use-admin-form-focus';

export interface CandidateRaceDay {
  id: number;
  onDate: string;
  status: string;
  featuredNameEn: string | null;
  featuredNameJa: string | null;
}

export function AdminPackageDaysForm({
  pkg,
  candidateDays,
  readOnly,
  locale,
}: {
  pkg: PackageAdminDetail;
  candidateDays: readonly CandidateRaceDay[];
  readOnly: boolean;
  locale: Locale;
}) {
  const t = useTranslations('admin.packages');
  const tStatus = useTranslations('admin.status');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(setPackageDaysAction, INITIAL_ADMIN_ACTION_STATE);
  const summaryRef = useAdminFormFocus(state);
  const canEdit = !readOnly && pkg.status === 'draft';
  const version = Math.max(pkg.version, state.version ?? 0);
  const chosenIds = new Set(
    state.values?.raceDayIds
      ? state.values.raceDayIds.split(',').map((s) => Number(s.trim())).filter(Boolean)
      : pkg.days.map((d) => d.raceDayId),
  );

  return (
    <section aria-labelledby="pkg-days-heading" className="space-y-4 border-t border-rule pt-8">
      <div className="space-y-1">
        <h2 id="pkg-days-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('sections.days')}
        </h2>
        <p className="text-base text-muted">{canEdit ? t('daysIntro') : t('daysLockedNote')}</p>
      </div>

      {!canEdit ? (
        pkg.days.length === 0 ? (
          <p className="text-base text-muted">{t('daysEmpty')}</p>
        ) : (
          <ol className="list-none divide-y divide-rule border-y border-rule p-0">
            {pkg.days.map((day) => (
              <li key={day.raceDayId} className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-base">
                <span className="font-medium text-ink tabular-nums">{formatRaceDate(day.onDate, locale)}</span>
                <span className="text-muted">
                  {[
                    locale === 'ja' ? (day.featuredRaceNameJa ?? day.featuredRaceNameEn) : day.featuredRaceNameEn,
                    tStatus(day.status),
                  ].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ol>
        )
      ) : (
        <form key={state.attemptId} action={formAction} noValidate className="space-y-4">
          <KeepEarlyInput />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="packageId" value={String(pkg.id)} />
          <input type="hidden" name="version" value={String(version)} />

          <FormErrorSummary title={tShared('errorSummaryTitle')} errors={state.errors} summaryRef={summaryRef} />
          <FormStatusBanner message={state.status === 'success' ? state.message : undefined} attemptId={state.attemptId} />
          {state.stale ? (
            <AdminStaleBox
              heading={tShared('staleHeading')}
              body={tShared('staleBody')}
              reloadHref={localizedPath(locale, `/admin/packages/${pkg.slug}`)}
              reloadLabel={tShared('reloadPage')}
            />
          ) : null}

          {candidateDays.length === 0 ? (
            <p className="text-base text-muted">{t('daysEmpty')}</p>
          ) : (
            <fieldset id="pkg-days" className="divide-y divide-rule border-y border-rule">
              <legend className="sr-only">{t('sections.days')}</legend>
              {candidateDays.map((day) => {
                const raceTitle =
                  locale === 'ja' ? (day.featuredNameJa ?? day.featuredNameEn ?? '') : (day.featuredNameEn ?? '');
                return (
                  <label key={day.id} className="flex min-h-[48px] cursor-pointer items-center justify-between gap-3 py-2 text-base text-ink">
                    <span className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        name="raceDayIds"
                        value={String(day.id)}
                        defaultChecked={chosenIds.has(day.id)}
                        className="h-5 w-5 shrink-0 accent-turf"
                      />
                      <span className="font-medium tabular-nums">{formatRaceDate(day.onDate, locale)}</span>
                      {raceTitle ? <span className="text-muted">{raceTitle}</span> : null}
                    </span>
                    <span className="text-muted">{tStatus(day.status as 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled')}</span>
                  </label>
                );
              })}
            </fieldset>
          )}
          <div>
            <AdminSubmitButton label={t('daysSaveButton')} pendingLabel={tShared('working')} />
          </div>
        </form>
      )}
    </section>
  );
}
