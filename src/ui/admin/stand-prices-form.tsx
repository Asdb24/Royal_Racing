'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { updateStandPricesAction } from '@/app/[locale]/admin/_actions/stand-prices-action';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { AdminRaceDayDetail } from '@/modules/admin';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { AdminStaleBox } from './admin-stale-box';
import { AdminSubmitButton } from './admin-submit-button';
import { DemoBlockedNote } from './demo-blocked-note';
import { formatMoneyInput } from './format-money-input';
import { useAdminFormFocus } from './use-admin-form-focus';

function initialPriceValues(day: AdminRaceDayDetail): Record<string, string> {
  const out: Record<string, string> = {};
  for (const stand of day.stands) {
    out[`price_${stand.standId}`] = formatMoneyInput(stand.priceMinor, day.currency);
  }
  return out;
}

export function StandPricesForm({ day, demoBlocked = false }: { day: AdminRaceDayDetail; demoBlocked?: boolean }) {
  const locale = useLocale();
  const t = useTranslations('admin.raceDayDetail');
  const tStands = useTranslations('admin.stands');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    updateStandPricesAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...initialPriceValues(day),
    ...(state.values ?? {}),
  }));
  const lastSyncedAttemptRef = useRef(0);
  const summaryRef = useAdminFormFocus(state);
  const currentVersion = Math.max(day.version, state.version ?? 0);
  const isOver = day.status === 'finished' || day.status === 'cancelled';
  const isLocked = isOver || demoBlocked;

  useEffect(() => {
    if (state.status !== 'success') return;
    if (state.attemptId === lastSyncedAttemptRef.current) return;
    let cancelled = false;
    const next = { ...initialPriceValues(day), ...(state.values ?? {}) };
    queueMicrotask(() => {
      if (!cancelled) {
        lastSyncedAttemptRef.current = state.attemptId;
        setValues(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [state.attemptId, state.status, state.values, day]);

  const fieldLabels: Record<string, string> = {};
  for (const stand of day.stands) {
    fieldLabels[`price-stand-${stand.standId}`] = t('priceLabel', {
      stand: tStands(stand.code),
      currency: day.currency,
    });
  }

  return (
    <section
      aria-labelledby="stand-prices-heading"
      className="flex flex-col gap-5 border-t border-rule pt-8"
    >
      <h2 id="stand-prices-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('pricesHeading', { currency: day.currency })}
      </h2>
      <p className="rr-prose text-sm text-muted">
        {day.currency === 'USD' ? t('pricesIntroUsd') : t('pricesIntroJpy')}
      </p>

      {demoBlocked && !isOver && day.stands.length > 0 ? (
        <DemoBlockedNote>{t('pricesDemoBlockedNote')}</DemoBlockedNote>
      ) : null}

      {day.stands.length === 0 ? (
        <p className="text-base text-muted">{t('noStands')}</p>
      ) : (
        <form action={formAction} noValidate className="flex flex-col gap-6">
          <KeepEarlyInput />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="raceDayId" value={String(day.id)} />
          <input type="hidden" name="slug" value={day.slug} />
          <input type="hidden" name="version" value={String(currentVersion)} />
          <input
            type="hidden"
            name="standIds"
            value={day.stands.map((s) => String(s.standId)).join(',')}
          />

          <FormErrorSummary
            title={tShared('errorSummaryTitle')}
            errors={state.errors}
            summaryRef={summaryRef}
            fieldLabels={fieldLabels}
          />
          <FormStatusBanner
            message={
              state.status === 'success' || state.status === 'warning' ? state.message : undefined
            }
            attemptId={state.attemptId}
          />

          {state.stale ? (
            <AdminStaleBox
              heading={tShared('staleHeading')}
              body={tShared('staleBody')}
              latestValues={state.latestValues}
              reloadHref={localizedPath(locale as Locale, `/admin/race-days/${day.slug}`)}
              reloadLabel={tShared('reloadPage')}
            />
          ) : null}

          <div className="divide-y divide-rule border-y border-rule">
            {day.stands.map((stand) => {
              const fieldName = `price_${stand.standId}`;
              const fieldId = `price-stand-${stand.standId}`;
              const error = state.fieldErrors[fieldId];
              const standLabel = tStands(stand.code);
              const meta = `${tStands(stand.kind)} · ${
                stand.covered ? tStands('covered') : tStands('openAir')
              } · ${t('inventorySummary', {
                sold: stand.soldCount,
                held: stand.heldCount,
                free: stand.freeCount,
                capacity: stand.capacity,
              })}`;

              return (
                <div
                  key={stand.standId}
                  className="grid grid-cols-1 gap-4 py-5 min-[768px]:grid-cols-[minmax(0,1fr)_16rem] min-[768px]:items-start"
                >
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-ink">{standLabel}</p>
                    <p className="mt-1 text-sm text-muted tabular-nums">{meta}</p>
                  </div>
                  <Field
                    id={fieldId}
                    label={t('priceLabel', { stand: standLabel, currency: day.currency })}
                    error={error}
                  >
                    <input
                      id={fieldId}
                      name={fieldName}
                      type="text"
                      inputMode={day.currency === 'USD' ? 'decimal' : 'numeric'}
                      disabled={isLocked}
                      value={values[fieldName] ?? ''}
                      onChange={(event) =>
                        setValues((prev) => ({ ...prev, [fieldName]: event.target.value }))
                      }
                      aria-invalid={error ? true : undefined}
                      aria-describedby={fieldDescribedBy(fieldId, { hasError: Boolean(error) })}
                      className={`${inputClasses(Boolean(error))} tabular-nums disabled:bg-mist disabled:text-muted`}
                    />
                  </Field>
                </div>
              );
            })}
          </div>

          {!isLocked ? (
            <div>
              <AdminSubmitButton label={t('savePrices')} pendingLabel={tShared('working')} />
            </div>
          ) : null}
        </form>
      )}
    </section>
  );
}
