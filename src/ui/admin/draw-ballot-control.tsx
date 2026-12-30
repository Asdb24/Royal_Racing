'use client';

import { useRef, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import type { AdminActionState } from '@/app/[locale]/admin/_actions/types';
import type { Locale } from '@/i18n/routing';
import { useBallotFormFocus } from '@/ui/ballot/use-ballot-form-focus';
import { FormErrorSummary } from '@/ui/form-error';
import { AdminSubmitButton } from './admin-submit-button';

export interface DrawBallotControlProps {
  lotteryId: number;
  slug: string;
  locale: Locale;
  closesText: string;
  isPastClose: boolean;
  demoBlocked: boolean;
  state: AdminActionState;
  formAction: (formData: FormData) => void;
}

export function DrawBallotControl({
  lotteryId,
  slug,
  locale,
  closesText,
  isPastClose,
  demoBlocked,
  state,
  formAction,
}: DrawBallotControlProps) {
  const t = useTranslations('ballot.admin');
  const tShared = useTranslations('admin.shared');
  const summaryRef = useBallotFormFocus(state);
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const summaryElRef = useRef<HTMLElement | null>(null);

  function handleDetailsKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key === 'Escape' && detailsRef.current?.open) {
      event.preventDefault();
      detailsRef.current.open = false;
      summaryElRef.current?.focus();
    }
  }

  return (
    <div className="space-y-4 border-t border-rule pt-5">
      <h3 className="text-[1.2rem] font-semibold text-ink">{t('drawHeading')}</h3>

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />

      {demoBlocked ? (
        <p className="rr-prose border-l-4 border-finish bg-mist px-4 py-3 text-base text-ink">
          {t('drawDemoBlocked')}
        </p>
      ) : !isPastClose ? (
        <p className="rr-prose text-base text-muted">
          {t('drawNotYetClosed', { time: closesText })}
        </p>
      ) : (
        <details ref={detailsRef} onKeyDown={handleDetailsKeyDown}>
          <summary
            ref={summaryElRef}
            className="inline-flex min-h-[48px] w-fit cursor-pointer list-none items-center justify-center rounded-[6px] border-2 border-finish bg-surface px-5 text-base font-medium text-finish hover:bg-finish hover:text-paper [&::-webkit-details-marker]:hidden"
          >
            {t('drawTrigger')}
          </summary>
          <form
            action={formAction}
            className="mt-3 flex flex-col gap-3 border-l-4 border-finish bg-mist px-4 py-4"
          >
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="lotteryId" value={String(lotteryId)} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="confirmDraw" value="1" />
            <p className="text-base font-semibold text-ink">{t('drawWarningHeading')}</p>
            <p className="rr-prose text-base text-ink">{t('drawWarningBody')}</p>
            <div>
              <AdminSubmitButton
                label={t('drawConfirmButton')}
                pendingLabel={tShared('working')}
                variant="danger"
              />
            </div>
          </form>
        </details>
      )}
    </div>
  );
}
