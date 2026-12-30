'use client';

import { useActionState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toggleRaceDayGateAction } from '@/app/[locale]/admin/_actions/race-day-gate-action';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import type { AdminRaceDayDetail } from '@/modules/admin';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { AdminSubmitButton } from './admin-submit-button';
import { DemoBlockedNote } from './demo-blocked-note';
import { useAdminFormFocus } from './use-admin-form-focus';

export function RaceDayGatePanel({ day, demoBlocked = false }: { day: AdminRaceDayDetail; demoBlocked?: boolean }) {
  const locale = useLocale();
  const t = useTranslations('admin.raceDayDetail');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    toggleRaceDayGateAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);

  const canOpen = day.status === 'on_sale' || day.status === 'closed';
  const showOpenButton = !day.gateOpen && canOpen;
  const showCloseButton = day.gateOpen;
  const describedBy = demoBlocked ? 'race-day-gate-demo-blocked' : undefined;

  return (
    <section
      aria-labelledby="race-day-gate-heading"
      className="flex flex-col gap-4 border-t border-rule pt-8"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="race-day-gate-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('gateHeading')}
        </h2>
        <p className="text-sm font-medium text-ink">
          {t(day.gateOpen ? 'gateStatusOpen' : 'gateStatusClosed')}
        </p>
      </div>

      <p className="rr-prose text-base text-muted">{t('gateHint')}</p>

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />

      {!day.gateOpen && !canOpen ? (
        <p className="text-sm text-muted">{t('gateBlockedNote')}</p>
      ) : null}

      {demoBlocked && (showOpenButton || showCloseButton) ? (
        <DemoBlockedNote id="race-day-gate-demo-blocked">{t('gateDemoBlockedNote')}</DemoBlockedNote>
      ) : null}

      <div className="flex flex-wrap gap-3">
        {showOpenButton ? (
          <form action={formAction}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="raceDayId" value={String(day.id)} />
            <input type="hidden" name="slug" value={day.slug} />
            <input type="hidden" name="gateOpen" value="true" />
            <AdminSubmitButton
              label={t('gateOpenButton')}
              pendingLabel={tShared('working')}
              variant="primary"
              disabled={demoBlocked}
              ariaDescribedBy={describedBy}
            />
          </form>
        ) : null}

        {showCloseButton ? (
          <form action={formAction}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="raceDayId" value={String(day.id)} />
            <input type="hidden" name="slug" value={day.slug} />
            <input type="hidden" name="gateOpen" value="false" />
            <AdminSubmitButton
              label={t('gateCloseButton')}
              pendingLabel={tShared('working')}
              variant="quiet"
              disabled={demoBlocked}
              ariaDescribedBy={describedBy}
            />
          </form>
        ) : null}
      </div>
    </section>
  );
}
