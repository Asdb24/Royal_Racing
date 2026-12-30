'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { updateRaceDayScheduleAction } from '@/app/[locale]/admin/_actions/race-day-schedule-action';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatDateTimeLocalInZone } from '@/lib/ballot-datetime';
import { formatStart } from '@/lib/dates';
import { formatReadableTimeZoneAbbr } from '@/lib/timezone-display';
import type { AdminRaceDayDetail } from '@/modules/admin';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { AdminStaleBox } from './admin-stale-box';
import { AdminSubmitButton } from './admin-submit-button';
import { ScheduleSoldWarning } from './schedule-sold-warning';
import { useAdminFormFocus } from './use-admin-form-focus';

export interface RaceDaySchedulePanelProps {
  day: AdminRaceDayDetail;
  soldTicketCount: number;
  isDemoAdmin: boolean;
  locale: Locale;
}

function ReadOnlyScheduleValues({
  day,
  soldTicketCount,
  locale,
  notice,
}: {
  day: AdminRaceDayDetail;
  soldTicketCount: number;
  locale: Locale;
  notice: string;
}) {
  const t = useTranslations('admin.schedule');
  const start = formatStart(day.firstRaceAt, day.timezone, locale);
  const tzAbbr = formatReadableTimeZoneAbbr(day.firstRaceAt, day.timezone, locale);

  return (
    <div className="space-y-4">
      <p className="rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink">
        {notice}
      </p>
      <dl className="grid grid-cols-1 gap-4 border-y border-rule py-4 min-[640px]:grid-cols-2 min-[900px]:grid-cols-4">
        <div>
          <dt className="text-base text-muted">{t('currentTimeLabel')}</dt>
          <dd className="mt-1 text-base font-semibold text-ink tabular-nums">
            {start.local} {tzAbbr}
          </dd>
        </div>
        <div>
          <dt className="text-base text-muted">{t('currentDateStatusLabel')}</dt>
          <dd className="mt-1 text-base font-semibold text-ink">
            {day.dateStatus === 'confirmed' ? t('dateStatusConfirmed') : t('dateStatusTentative')}
          </dd>
        </div>
        <div>
          <dt className="text-base text-muted">{t('currentEstimatedLabel')}</dt>
          <dd className="mt-1 text-base font-semibold text-ink">
            {day.timeEstimated ? t('yesLabel') : t('noLabel')}
          </dd>
        </div>
        <div>
          <dt className="text-base text-muted">{t('soldTicketsLabel')}</dt>
          <dd className="mt-1 text-base font-semibold text-ink tabular-nums">{soldTicketCount}</dd>
        </div>
      </dl>
    </div>
  );
}

function EditableScheduleForm({
  day,
  soldTicketCount,
  locale,
}: {
  day: AdminRaceDayDetail;
  soldTicketCount: number;
  locale: Locale;
}) {
  const t = useTranslations('admin.schedule');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    updateRaceDayScheduleAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);
  const currentVersion = Math.max(day.version, state.version ?? 0);
  const tzAbbr = formatReadableTimeZoneAbbr(day.firstRaceAt, day.timezone, locale);
  const defaultLocal = formatDateTimeLocalInZone(day.firstRaceAt, day.timezone);

  const firstRaceVal = state.values?.firstRaceAt ?? defaultLocal;
  const dateStatusVal = state.values?.dateStatus ?? day.dateStatus;
  const timeEstVal = state.values?.timeEstimated ? state.values.timeEstimated === '1' : day.timeEstimated;
  const noteVal = state.values?.note ?? '';
  const ackVal = state.values?.acknowledgeSoldTickets === '1';

  return (
    <form key={state.attemptId} action={formAction} noValidate className="flex flex-col gap-5">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="raceDayId" value={String(day.id)} />
      <input type="hidden" name="slug" value={day.slug} />
      <input type="hidden" name="timezone" value={day.timezone} />
      <input type="hidden" name="version" value={String(currentVersion)} />

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{
          'schedule-first-race-at': t('fields.firstRaceAt', { tz: tzAbbr }),
          'schedule-note': t('fields.note'),
          'schedule-ack-sold': t('fields.acknowledgeSoldTickets'),
        }}
      />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} attemptId={state.attemptId} />
      {state.stale ? (
        <AdminStaleBox
          heading={tShared('staleHeading')}
          body={tShared('staleBody')}
          latestValues={state.latestValues}
          reloadHref={localizedPath(locale, `/admin/race-days/${day.slug}`)}
          reloadLabel={tShared('reloadPage')}
        />
      ) : null}

      <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-2">
        <Field
          id="schedule-first-race-at"
          label={t('fields.firstRaceAt', { tz: tzAbbr })}
          hint={t('hints.firstRaceAt')}
          error={state.fieldErrors['schedule-first-race-at']}
          required
        >
          <input
            id="schedule-first-race-at"
            name="firstRaceAt"
            type="datetime-local"
            required
            defaultValue={firstRaceVal}
            aria-invalid={Boolean(state.fieldErrors['schedule-first-race-at']) || undefined}
            aria-describedby={fieldDescribedBy('schedule-first-race-at', {
              hasHint: true,
              hasError: Boolean(state.fieldErrors['schedule-first-race-at']),
            })}
            className={`${inputClasses(Boolean(state.fieldErrors['schedule-first-race-at']))} tabular-nums`}
          />
        </Field>
        <Field id="schedule-date-status" label={t('fields.dateStatus')} required>
          <select
            id="schedule-date-status"
            name="dateStatus"
            defaultValue={dateStatusVal}
            className={inputClasses(false)}
          >
            <option value="confirmed">{t('dateStatusConfirmed')}</option>
            <option value="tentative">{t('dateStatusTentative')}</option>
          </select>
        </Field>
      </div>

      <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-base text-ink">
        <input type="checkbox" name="timeEstimated" value="1" defaultChecked={timeEstVal} className="h-5 w-5 shrink-0 accent-turf" />
        <span>{t('fields.timeEstimated')}</span>
      </label>

      <Field id="schedule-note" label={t('fields.note')} hint={t('hints.note')} error={state.fieldErrors['schedule-note']} required>
        <textarea
          id="schedule-note"
          name="note"
          rows={2}
          maxLength={500}
          required
          defaultValue={noteVal}
          aria-invalid={Boolean(state.fieldErrors['schedule-note']) || undefined}
          aria-describedby={fieldDescribedBy('schedule-note', {
            hasHint: true,
            hasError: Boolean(state.fieldErrors['schedule-note']),
          })}
          className={inputClasses(Boolean(state.fieldErrors['schedule-note']))}
        />
      </Field>

      {soldTicketCount > 0 ? (
        <ScheduleSoldWarning
          title={t('soldWarningTitle', { count: soldTicketCount })}
          body={t('soldWarningBody')}
          checkboxLabel={t('ackCheckboxLabel')}
          defaultChecked={ackVal}
          error={state.fieldErrors['schedule-ack-sold']}
        />
      ) : null}

      <p className="text-base text-muted">{t('beforeCommitNote')}</p>
      <div>
        <AdminSubmitButton label={t('saveButton')} pendingLabel={tShared('working')} />
      </div>
    </form>
  );
}

export function RaceDaySchedulePanel({
  day,
  soldTicketCount,
  isDemoAdmin,
  locale,
}: RaceDaySchedulePanelProps) {
  const t = useTranslations('admin.schedule');
  const tStatus = useTranslations('admin.status');
  const isLocked = day.status === 'finished' || day.status === 'cancelled';

  return (
    <section aria-labelledby="race-day-schedule-heading" className="flex flex-col gap-5 border-t border-rule pt-8">
      <div className="space-y-1">
        <h2 id="race-day-schedule-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('heading')}
        </h2>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
      </div>

      {isDemoAdmin ? (
        <ReadOnlyScheduleValues
          day={day}
          soldTicketCount={soldTicketCount}
          locale={locale}
          notice={t('demoReadOnlyNotice')}
        />
      ) : isLocked ? (
        <ReadOnlyScheduleValues
          day={day}
          soldTicketCount={soldTicketCount}
          locale={locale}
          notice={t('lockedStatusNotice', { status: tStatus(day.status) })}
        />
      ) : (
        <EditableScheduleForm day={day} soldTicketCount={soldTicketCount} locale={locale} />
      )}
    </section>
  );
}
