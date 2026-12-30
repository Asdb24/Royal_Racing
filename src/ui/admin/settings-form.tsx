'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { saveSettingsAction } from '@/app/[locale]/admin/_actions/settings-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { AdminSettingsSnapshot } from '@/modules/admin';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { AdminStaleBox } from './admin-stale-box';
import { AdminSubmitButton } from './admin-submit-button';
import { useAdminFormFocus } from './use-admin-form-focus';

interface NumericFieldSpec {
  id: string;
  name: string;
  labelKey: string;
  hintKey: string;
  min: number;
  max: number;
}

const HOLD_FIELDS: readonly NumericFieldSpec[] = [
  { id: 'setting-hold-minutes', name: 'holdMinutes', labelKey: 'holdMinutesLabel', hintKey: 'holdMinutesHint', min: 1, max: 120 },
  { id: 'setting-hold-extensions', name: 'holdExtensions', labelKey: 'holdExtensionsLabel', hintKey: 'holdExtensionsHint', min: 0, max: 10 },
  { id: 'setting-tickets-per-day', name: 'ticketsPerDay', labelKey: 'ticketsPerDayLabel', hintKey: 'ticketsPerDayHint', min: 1, max: 20 },
  { id: 'setting-sales-close-minutes', name: 'salesCloseMinutes', labelKey: 'salesCloseMinutesLabel', hintKey: 'salesCloseMinutesHint', min: 0, max: 1440 },
];

const REFUND_FIELDS: readonly NumericFieldSpec[] = [
  { id: 'setting-refund-full-hours', name: 'refundFullHours', labelKey: 'refundFullHoursLabel', hintKey: 'refundFullHoursHint', min: 1, max: 8760 },
  { id: 'setting-refund-partial-hours', name: 'refundPartialHours', labelKey: 'refundPartialHoursLabel', hintKey: 'refundPartialHoursHint', min: 0, max: 8760 },
  { id: 'setting-refund-partial-percent', name: 'refundPartialPercent', labelKey: 'refundPartialPercentLabel', hintKey: 'refundPartialPercentHint', min: 0, max: 100 },
];

function initialFormValues(initial: AdminSettingsSnapshot): Record<string, string> {
  return {
    holdMinutes: String(initial.values.holdMinutes),
    holdExtensions: String(initial.values.holdExtensions),
    ticketsPerDay: String(initial.values.ticketsPerDay),
    salesCloseMinutes: String(initial.values.salesCloseMinutes),
    refundFullHours: String(initial.values.refundFullHours),
    refundPartialHours: String(initial.values.refundPartialHours),
    refundPartialPercent: String(Math.round(initial.values.refundPartialBps / 100)),
  };
}

export function SettingsForm({ initial }: { initial: AdminSettingsSnapshot }) {
  const locale = useLocale();
  const t = useTranslations('admin.settings');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(saveSettingsAction, INITIAL_ADMIN_ACTION_STATE);
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...initialFormValues(initial),
    ...(state.values ?? {}),
  }));
  const summaryRef = useAdminFormFocus(state);
  const currentVersion = Math.max(initial.version, state.version ?? 0);
  const fieldLabels: Record<string, string> = {};
  for (const spec of [...HOLD_FIELDS, ...REFUND_FIELDS]) {
    fieldLabels[spec.id] = t(spec.labelKey as 'holdMinutesLabel');
  }

  const renderField = (spec: NumericFieldSpec) => {
    const error = state.fieldErrors[spec.id];
    return (
      <Field
        key={spec.id}
        id={spec.id}
        label={t(spec.labelKey as 'holdMinutesLabel')}
        hint={t(spec.hintKey as 'holdMinutesHint')}
        error={error}
        required
      >
        <input
          id={spec.id}
          name={spec.name}
          type="text"
          inputMode="numeric"
          required
          value={values[spec.name] ?? ''}
          onChange={(event) =>
            setValues((prev) => ({ ...prev, [spec.name]: event.target.value }))
          }
          aria-invalid={error ? true : undefined}
          aria-describedby={fieldDescribedBy(spec.id, {
            hasHint: true,
            hasError: Boolean(error),
          })}
          className={`${inputClasses(Boolean(error))} max-w-[16rem] tabular-nums`}
        />
      </Field>
    );
  };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-8">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="version" value={String(currentVersion)} />

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={fieldLabels}
      />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />

      {state.stale ? (
        <AdminStaleBox
          heading={tShared('staleHeading')}
          body={tShared('staleBody')}
          latestValues={state.latestValues}
          reloadHref={localizedPath(locale as Locale, '/admin/settings')}
          reloadLabel={tShared('reloadPage')}
        />
      ) : null}

      <p className="text-base text-muted">{tShared('requiredHint')}</p>

      <section aria-labelledby="hold-settings-heading" className="flex flex-col gap-5 border-t border-rule pt-6">
        <h2 id="hold-settings-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('holdSectionHeading')}
        </h2>
        <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-2">
          {HOLD_FIELDS.map(renderField)}
        </div>
      </section>

      <section aria-labelledby="refund-settings-heading" className="flex flex-col gap-5 border-t border-rule pt-6">
        <h2 id="refund-settings-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('refundSectionHeading')}
        </h2>
        <p className="rr-prose text-base text-muted">{t('refundNote')}</p>
        <div className="grid grid-cols-1 gap-5 min-[768px]:grid-cols-2">
          {REFUND_FIELDS.map(renderField)}
        </div>
      </section>

      <div className="pt-2">
        <AdminSubmitButton label={t('saveButton')} pendingLabel={tShared('working')} />
      </div>
    </form>
  );
}
