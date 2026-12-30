'use client';

import { useActionState, useRef, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  INITIAL_BALLOT_ACTION_STATE,
  type BallotActionState,
} from '@/app/[locale]/ballot/action-types';
import { withdrawBallotEntryAction } from '@/app/[locale]/ballot/actions';
import type { Locale } from '@/i18n/routing';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { SubmitButton } from '@/ui/submit-button';
import { useBallotFormFocus } from './use-ballot-form-focus';

export interface BallotWithdrawFormProps {
  entryId: number;
  slug: string;
  locale: Locale;
  closesLabel: string;
  state?: BallotActionState;
  formAction?: (formData: FormData) => void;
}

export function BallotWithdrawForm({
  entryId,
  slug,
  locale,
  closesLabel,
  state: controlledState,
  formAction: controlledAction,
}: BallotWithdrawFormProps) {
  const t = useTranslations('ballot.raceDay');
  const tActions = useTranslations('ballot.actions');
  const tErrors = useTranslations('ballot.formErrors');
  const [localState, localAction] = useActionState(
    withdrawBallotEntryAction,
    INITIAL_BALLOT_ACTION_STATE,
  );
  const state = controlledState ?? localState;
  const formAction = controlledAction ?? localAction;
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
    <div className="flex flex-col gap-3">
      <FormErrorSummary
        title={tErrors('summaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      {controlledState ? null : (
        <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />
      )}

      <details ref={detailsRef} onKeyDown={handleDetailsKeyDown}>
        <summary
          ref={summaryElRef}
          className="inline-flex min-h-[44px] w-fit cursor-pointer list-none items-center justify-center rounded-[6px] border border-ink bg-transparent px-5 text-base font-medium text-ink hover:bg-mist [&::-webkit-details-marker]:hidden"
        >
          {t('withdrawSummary')}
        </summary>
        <form
          action={formAction}
          className="mt-3 flex flex-col gap-3 border-l-4 border-finish bg-mist px-4 py-4"
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="entryId" value={String(entryId)} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="confirmWithdraw" value="1" />
          <p className="rr-prose text-base text-ink">
            {t('withdrawWarning', { time: closesLabel })}
          </p>
          <div>
            <SubmitButton variant="danger" pendingLabel={tActions('withdrawing')}>
              {t('withdrawConfirm')}
            </SubmitButton>
          </div>
        </form>
      </details>
    </div>
  );
}
