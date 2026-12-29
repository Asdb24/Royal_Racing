'use client';

import { useActionState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { revokeSessionAction } from '@/app/[locale]/(account)/_actions/profile-actions';
import { INITIAL_ACTION_STATE } from '@/app/[locale]/(account)/_actions/types';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { SubmitButton } from './submit-button';
import { useFormFocus } from './use-form-focus';

export interface SessionViewItem {
  id: string;
  deviceLabel: string;
  createdAtLabel: string;
  expiresAtLabel: string;
  isCurrent: boolean;
}

export function SessionsList({
  sessions,
}: {
  sessions: readonly SessionViewItem[];
}) {
  const locale = useLocale();
  const t = useTranslations('account.profile');
  const tShared = useTranslations('account.shared');
  const [state, formAction] = useActionState(
    revokeSessionAction,
    INITIAL_ACTION_STATE,
  );
  const summaryRef = useFormFocus(state);

  return (
    <div className="mt-5 flex flex-col gap-4">
      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <FormStatusBanner attemptId={state.attemptId}
        message={state.status === 'success' ? state.message : undefined}
      />

      <ul className="divide-y divide-rule border-y border-rule">
        {sessions.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-4 py-4"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">{item.deviceLabel}</span>
                {item.isCurrent ? (
                  <span className="rounded-[4px] border border-ink bg-mist px-2 py-0.5 text-sm font-medium text-ink">
                    {t('thisDeviceBadge')}
                  </span>
                ) : null}
              </div>
              <p className="text-sm text-muted">
                {t('signedInAt', { date: item.createdAtLabel })}
              </p>
              <p className="text-sm text-muted">
                {t('expiresAt', { date: item.expiresAtLabel })}
              </p>
            </div>

            <form action={formAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="sessionId" value={item.id} />
              <input
                type="hidden"
                name="isCurrent"
                value={item.isCurrent ? '1' : '0'}
              />
              <SubmitButton
                label={
                  item.isCurrent
                    ? t('revokeThisDeviceButton')
                    : t('revokeDeviceButton')
                }
                ariaLabel={
                  item.isCurrent
                    ? t('revokeThisDeviceAriaLabel', {
                        device: item.deviceLabel,
                        date: item.createdAtLabel,
                      })
                    : t('revokeDeviceAriaLabel', {
                        device: item.deviceLabel,
                        date: item.createdAtLabel,
                      })
                }
                pendingLabel={tShared('working')}
                variant="quiet"
              />
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}
