'use client';

import { useActionState, useRef, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { changePackageStatusAction } from '@/app/[locale]/admin/_actions/package-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { PackageAdminDetail, PackageStatus } from '@/modules/packages';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { AdminStaleBox } from '../admin-stale-box';
import { AdminSubmitButton } from '../admin-submit-button';
import { useAdminFormFocus } from '../use-admin-form-focus';

const CANCEL_SUMMARY_CLASS =
  'rr-btn inline-flex min-h-[48px] cursor-pointer list-none items-center justify-center rounded-[6px] border-2 border-finish bg-surface px-5 font-medium text-finish hover:bg-finish hover:text-paper [&::-webkit-details-marker]:hidden';

export function AdminPackageStatusPanel({
  pkg,
  readOnly,
  locale,
}: {
  pkg: PackageAdminDetail;
  readOnly: boolean;
  locale: Locale;
}) {
  const t = useTranslations('admin.packages');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    changePackageStatusAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);
  const cancelDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const cancelSummaryRef = useRef<HTMLElement | null>(null);
  const version = Math.max(pkg.version, state.version ?? 0);

  function handleCancelKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key === 'Escape' && cancelDetailsRef.current?.open) {
      event.preventDefault();
      cancelDetailsRef.current.open = false;
      cancelSummaryRef.current?.focus();
    }
  }

  return (
    <section aria-labelledby="pkg-status-heading" className="space-y-4 border-t border-rule pt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="pkg-status-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('sections.status')}
        </h2>
        <p className="text-base font-medium text-ink">{t(`status.${pkg.status}`)}</p>
      </div>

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

      {readOnly || pkg.allowedTransitions.length === 0 ? null : (
        <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-2">
          {pkg.allowedTransitions.map((target: PackageStatus) => {
            if (target === 'draft') return null;
            const label =
              pkg.status === 'closed' && target === 'on_sale'
                ? t('statusActions.reopen')
                : t(`statusActions.${target}`);
            const hint = t(`statusHints.${target}`);
            if (target === 'cancelled') {
              return (
                <div key={target} className="flex flex-col justify-between gap-3 rounded-[6px] border border-rule bg-surface p-5">
                  <p className="text-base text-muted">{hint}</p>
                  <details ref={cancelDetailsRef} onKeyDown={handleCancelKeyDown}>
                    <summary ref={cancelSummaryRef} className={CANCEL_SUMMARY_CLASS}>{label}</summary>
                    <form action={formAction} className="mt-3 space-y-3 border-t-2 border-finish pt-4">
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="packageId" value={String(pkg.id)} />
                      <input type="hidden" name="version" value={String(version)} />
                      <input type="hidden" name="from" value={pkg.status} />
                      <input type="hidden" name="to" value="cancelled" />
                      <p className="text-base font-semibold text-ink">{t('confirmCancelHeading')}</p>
                      <p className="text-base text-ink">{t('confirmCancelBody')}</p>
                      <AdminSubmitButton label={t('confirmCancelButton')} pendingLabel={tShared('working')} variant="danger" />
                    </form>
                  </details>
                </div>
              );
            }
            return (
              <form key={target} action={formAction} className="flex flex-col justify-between gap-3 rounded-[6px] border border-rule bg-surface p-5">
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="packageId" value={String(pkg.id)} />
                <input type="hidden" name="version" value={String(version)} />
                <input type="hidden" name="from" value={pkg.status} />
                <input type="hidden" name="to" value={target} />
                <p className="text-base text-muted">{hint}</p>
                <div>
                  <AdminSubmitButton
                    label={label}
                    pendingLabel={tShared('working')}
                    variant={target === 'on_sale' ? 'primary' : 'quiet'}
                  />
                </div>
              </form>
            );
          })}
        </div>
      )}
    </section>
  );
}
