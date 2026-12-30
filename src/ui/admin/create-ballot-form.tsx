'use client';

import { useTranslations } from 'next-intl';
import type { AdminActionState } from '@/app/[locale]/admin/_actions/types';
import type { Locale } from '@/i18n/routing';
import { formatDateTimeLocalInZone } from '@/lib/ballot-datetime';
import { viewerTimeZone } from '@/lib/dates';
import { formatReadableTimeZoneAbbr } from '@/lib/timezone-display';
import { useBallotFormFocus } from '@/ui/ballot/use-ballot-form-focus';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { AdminSubmitButton } from './admin-submit-button';

export interface CreateBallotFormProps {
  raceDayId: number;
  slug: string;
  locale: Locale;
  defaultClaimHours: number;
  defaultOpensAtIso: string;
  defaultClosesAtIso: string;
  state: AdminActionState;
  formAction: (formData: FormData) => void;
}

export function CreateBallotForm({
  raceDayId,
  slug,
  locale,
  defaultClaimHours,
  defaultOpensAtIso,
  defaultClosesAtIso,
  state,
  formAction,
}: CreateBallotFormProps) {
  const t = useTranslations('ballot.admin');
  const tShared = useTranslations('admin.shared');
  const summaryRef = useBallotFormFocus(state);
  const tz = viewerTimeZone(locale);
  const defaultOpens = new Date(defaultOpensAtIso);
  const defaultCloses = new Date(defaultClosesAtIso);
  const opensTzAbbr = formatReadableTimeZoneAbbr(defaultOpens, tz, locale);
  const closesTzAbbr = formatReadableTimeZoneAbbr(defaultCloses, tz, locale);

  const opensId = 'ballot-opens-at';
  const closesId = 'ballot-closes-at';
  const hoursId = 'ballot-claim-hours';
  const opensErr = state.fieldErrors[opensId];
  const closesErr = state.fieldErrors[closesId];
  const hoursErr = state.fieldErrors[hoursId];
  const opensVal = state.values?.registrationOpensAt ?? formatDateTimeLocalInZone(defaultOpens, tz);
  const closesVal = state.values?.registrationClosesAt ?? formatDateTimeLocalInZone(defaultCloses, tz);
  const hoursVal = state.values?.claimWindowHours ?? String(defaultClaimHours);

  const opensLabel = t('opensLabel', { tz: opensTzAbbr });
  const closesLabel = t('closesLabel', { tz: closesTzAbbr });
  const hoursLabel = t('claimHoursLabel');

  return (
    <form
      key={state.attemptId}
      action={formAction}
      noValidate
      className="flex flex-col gap-5 border-t border-rule pt-5"
    >
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="raceDayId" value={String(raceDayId)} />
      <input type="hidden" name="slug" value={slug} />

      <h3 className="text-[1.2rem] font-semibold text-ink">{t('createHeading')}</h3>

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{
          [opensId]: opensLabel,
          [closesId]: closesLabel,
          [hoursId]: hoursLabel,
        }}
      />

      <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-3">
        <Field id={opensId} label={opensLabel} hint={t('opensHint')} error={opensErr} required>
          <input
            id={opensId}
            name="registrationOpensAt"
            type="datetime-local"
            required
            defaultValue={opensVal}
            aria-invalid={Boolean(opensErr) || undefined}
            aria-describedby={fieldDescribedBy(opensId, { hasHint: true, hasError: Boolean(opensErr) })}
            className={`${inputClasses(Boolean(opensErr))} tabular-nums`}
          />
        </Field>

        <Field id={closesId} label={closesLabel} hint={t('closesHint')} error={closesErr} required>
          <input
            id={closesId}
            name="registrationClosesAt"
            type="datetime-local"
            required
            defaultValue={closesVal}
            aria-invalid={Boolean(closesErr) || undefined}
            aria-describedby={fieldDescribedBy(closesId, { hasHint: true, hasError: Boolean(closesErr) })}
            className={`${inputClasses(Boolean(closesErr))} tabular-nums`}
          />
        </Field>

        <Field id={hoursId} label={hoursLabel} hint={t('claimHoursHint')} error={hoursErr} required>
          <input
            id={hoursId}
            name="claimWindowHours"
            type="number"
            min={1}
            max={168}
            step={1}
            inputMode="numeric"
            required
            defaultValue={hoursVal}
            aria-invalid={Boolean(hoursErr) || undefined}
            aria-describedby={fieldDescribedBy(hoursId, { hasHint: true, hasError: Boolean(hoursErr) })}
            className={`${inputClasses(Boolean(hoursErr))} tabular-nums`}
          />
        </Field>
      </div>

      <p className="rr-prose border-l-4 border-field bg-mist px-4 py-3 text-base text-ink">
        {t('createBeforeCommit')}
      </p>

      <div>
        <AdminSubmitButton
          label={t('createSubmit')}
          pendingLabel={tShared('working')}
          variant="primary"
        />
      </div>
    </form>
  );
}
