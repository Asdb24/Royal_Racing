'use client';

import { useActionState, useEffect } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { INITIAL_SIMULATOR_STATE } from '@/app/[locale]/pay/simulator/[ref]/action-types';
import { simulateOutcomeAction } from '@/app/[locale]/pay/simulator/[ref]/actions';
import type { SimulatorSessionData } from '@/app/[locale]/pay/simulator/[ref]/simulator-data';
import { Link, useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { buttonClasses } from '@/ui/button';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';
import styles from './simulator.module.css';

export interface SimulatorGatewayProps {
  session: SimulatorSessionData;
  locale: Locale;
}

type OutcomeValue = 'succeeded' | 'declined' | 'close' | 'late';

/** The form itself knows which outcome was sent, so choosing one draws nothing before it is sent. */
function OutcomeButton({
  value,
  isPending,
  tone = '',
  title,
  description,
  descriptionClass = 'text-muted',
}: {
  value: OutcomeValue;
  isPending: boolean;
  tone?: string | undefined;
  title: string;
  description: string;
  descriptionClass?: string;
}) {
  const { data } = useFormStatus();
  return (
    <SubmitButton
      variant="unstyled"
      pending={isPending}
      aria-busy={isPending && data?.get('outcome') === value ? true : undefined}
      name="outcome"
      value={value}
      className={`${styles.outcomeButton} ${tone}`}
    >
      <span className="text-[1.05rem] font-semibold">{title}</span>
      <span className={`mt-1 text-sm ${descriptionClass}`}>{description}</span>
    </SubmitButton>
  );
}

function SimulatorOutcomeButtons({
  locale,
  gatewayRef,
  isPending,
  formAction,
}: {
  locale: Locale;
  gatewayRef: string;
  isPending: boolean;
  formAction: (payload: FormData) => void;
}) {
  const t = useTranslations('orders.simulator');
  return (
    <form action={formAction} onSubmit={guardFormSubmit(isPending)} className="space-y-3">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="gatewayRef" value={gatewayRef} />

      <fieldset className="space-y-3">
        <legend className="mb-2 text-base font-semibold text-ink">
          {t('chooseOutcomeLegend')}
        </legend>

        <p role="status" aria-live="polite" className={isPending ? 'text-base font-medium text-ink' : 'sr-only'}>
          {isPending ? t('processing') : ''}
        </p>

        <OutcomeButton
          value="succeeded"
          isPending={isPending}
          tone={styles.outcomeButtonPrimary}
          title={t('outcomeSucceeded')}
          description={t('outcomeSucceededDesc')}
          descriptionClass="opacity-95"
        />
        <OutcomeButton
          value="declined"
          isPending={isPending}
          tone={styles.outcomeButtonDanger}
          title={t('outcomeDeclined')}
          description={t('outcomeDeclinedDesc')}
          descriptionClass="text-ink"
        />
        <OutcomeButton value="close" isPending={isPending} title={t('outcomeClose')} description={t('outcomeCloseDesc')} />
        <OutcomeButton value="late" isPending={isPending} title={t('outcomeLate')} description={t('outcomeLateDesc')} />
      </fieldset>
    </form>
  );
}

export function SimulatorGateway({ session, locale }: SimulatorGatewayProps) {
  const t = useTranslations('orders.simulator');
  const tOrders = useTranslations('orders');
  const router = useRouter();
  const [state, formAction, isPending] = useActionState(
    simulateOutcomeAction,
    INITIAL_SIMULATOR_STATE,
  );
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) router.refresh();
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, [router]);

  const amountText = formatMoney(session.amountMinor, session.currency, locale);
  const effectiveStatus =
    state.status === 'closed' && state.paymentStatus
      ? state.paymentStatus
      : session.paymentStatus;
  const isOpen = effectiveStatus === 'open';

  return (
    <div className={`${styles.shell} py-8 min-[900px]:py-14`}>
      <div className="mx-auto w-[min(760px,100%-32px)]">
        <div className={styles.card}>
          <div className={`${styles.topbar} flex flex-wrap items-center justify-between gap-2 px-5 py-3`}>
            <p className="font-mono text-base font-semibold tracking-tight">{t('processorName')}</p>
            <span className="rounded-[4px] border border-paper px-2.5 py-0.5 text-sm font-medium">{t('externalBadge')}</span>
          </div>

          <div className="space-y-6 p-6 min-[640px]:p-8">
            <div>
              <h1 tabIndex={-1} className="text-[clamp(1.75rem,3.5vw,2.35rem)] font-semibold text-ink">{t('heading')}</h1>
              <p className="mt-2 text-base text-muted">{t('separateNotice')}</p>
              <p className="mt-2 font-medium text-ink">{t('noRealCardNotice')}</p>
            </div>

            <dl className="grid grid-cols-1 gap-4 rounded-[6px] border border-rule bg-paper p-4 min-[640px]:grid-cols-2">
              <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('merchantLabel')}</dt><dd className="font-semibold text-ink">{t('merchantValue')}</dd></div>
              <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('amountLabel')}</dt><dd className="text-[1.4rem] font-semibold tabular-nums text-ink">{amountText}</dd></div>
              <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('orderLabel')}</dt><dd className="font-mono text-base text-ink">{session.orderCode}</dd></div>
              <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('cardPreviewLabel')}</dt><dd className="font-mono text-base text-ink">{t('cardPreviewValue')}</dd></div>
            </dl>

            {state.status === 'error' && state.message ? (
              <div role="alert" className="rounded-[6px] border-2 border-finish bg-surface p-4 text-base font-medium text-finish">{state.message}</div>
            ) : null}

            {!isOpen ? (
              <div className="space-y-4 rounded-[6px] border border-ink bg-paper p-5">
                <h2 className="text-[1.25rem] font-semibold text-ink">{t('closedHeading')}</h2>
                <p className="text-base text-muted">{t('closedBody', { status: tOrders(`paymentStatus.${effectiveStatus}`) })}</p>
                <div className="flex flex-wrap gap-3">
                  <Link href={`/orders/${session.orderCode}`} className={buttonClasses('primary')}>{t('returnToOrder')}</Link>
                  <Link href={`/checkout/${session.orderCode}`} className={buttonClasses('quiet')}>{t('returnToCheckout')}</Link>
                </div>
              </div>
            ) : (
              <SimulatorOutcomeButtons
                locale={locale}
                gatewayRef={session.gatewayRef}
                isPending={isPending}
                formAction={formAction}
              />
            )}

            <details data-testid="simulator-technical-details" className="group rounded-[6px] border border-rule bg-paper p-4">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 font-medium text-ink">
                <span>{t('technicalSummary')}</span>
                <span aria-hidden="true" className="group-open:hidden">+</span>
                <span aria-hidden="true" className="hidden group-open:inline">−</span>
              </summary>
              <dl className="mt-3 grid grid-cols-1 gap-3 border-t border-rule pt-3 text-[max(16px,0.9rem)] min-[640px]:grid-cols-2">
                <div className="min-w-0"><dt className="text-muted">{t('technicalRefLabel')}</dt><dd className="break-all font-mono text-ink">{session.gatewayRef}</dd></div>
                <div className="min-w-0"><dt className="text-muted">{t('technicalWebhookLabel')}</dt><dd className="break-all font-mono text-ink">/api/webhooks/simulator</dd></div>
                <div className="min-w-0"><dt className="text-muted">{t('technicalSignatureLabel')}</dt><dd className="break-all font-mono text-ink">x-simulator-signature</dd></div>
                <div className="min-w-0"><dt className="text-muted">{t('technicalEventsLabel')}</dt><dd className="break-all font-mono text-ink">payment.succeeded, payment.declined</dd></div>
              </dl>
              <p className="mt-3 text-[max(16px,0.9rem)] text-muted">{t('technicalNote')}</p>
            </details>
          </div>
        </div>
      </div>
    </div>
  );
}
