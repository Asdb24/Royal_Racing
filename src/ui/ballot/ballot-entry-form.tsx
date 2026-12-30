'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import {
  INITIAL_BALLOT_ACTION_STATE,
  type BallotActionState,
} from '@/app/[locale]/ballot/action-types';
import { submitBallotEntryAction } from '@/app/[locale]/ballot/actions';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { SubmitButton } from '@/ui/submit-button';
import { useBallotFormFocus } from './use-ballot-form-focus';

export interface BallotStandOption {
  standId: number;
  label: string;
  priceMinor: number;
  currency: 'USD' | 'JPY';
  capacity: number;
}

export interface BallotEntryFormProps {
  lotteryId: number;
  slug: string;
  locale: Locale;
  stands: readonly BallotStandOption[];
  maxTickets: number;
  claimWindowHours: number;
  state?: BallotActionState;
  formAction?: (formData: FormData) => void;
}

export function BallotEntryForm({
  lotteryId,
  slug,
  locale,
  stands,
  maxTickets,
  claimWindowHours,
  state: controlledState,
  formAction: controlledAction,
}: BallotEntryFormProps) {
  const t = useTranslations('ballot.raceDay');
  const tActions = useTranslations('ballot.actions');
  const tErrors = useTranslations('ballot.formErrors');
  const [localState, localAction] = useActionState(
    submitBallotEntryAction,
    INITIAL_BALLOT_ACTION_STATE,
  );
  const state = controlledState ?? localState;
  const formAction = controlledAction ?? localAction;
  const summaryRef = useBallotFormFocus(state);

  const standId = 'ballot-stand';
  const qtyId = 'ballot-quantity';
  const standError = state.fieldErrors[standId];
  const qtyError = state.fieldErrors[qtyId];
  const cappedMax = Math.max(1, Math.min(6, maxTickets));
  const quantityOptions = Array.from({ length: cappedMax }, (_, i) => i + 1);
  const defaultStand = state.values?.standId ?? String(stands[0]?.standId ?? '');
  const defaultQty = state.values?.quantity ?? '1';

  return (
    <form
      key={state.attemptId}
      action={formAction}
      noValidate
      className="flex flex-col gap-5 border-t-2 border-ink pt-6"
    >
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="lotteryId" value={String(lotteryId)} />
      <input type="hidden" name="slug" value={slug} />

      <h3 className="text-[1.35rem] font-semibold text-ink">{t('formHeading')}</h3>

      <FormErrorSummary
        title={tErrors('summaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{
          [standId]: t('standLabel'),
          [qtyId]: t('quantityLabel'),
        }}
      />
      {controlledState ? null : (
        <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />
      )}

      <div className="grid grid-cols-1 gap-5 min-[640px]:grid-cols-2">
        <Field id={standId} label={t('standLabel')} hint={t('standHint')} error={standError} required>
          <select
            id={standId}
            name="standId"
            required
            defaultValue={defaultStand}
            aria-invalid={Boolean(standError) || undefined}
            aria-describedby={fieldDescribedBy(standId, { hasHint: true, hasError: Boolean(standError) })}
            className={inputClasses(Boolean(standError))}
          >
            {stands.map((stand) => (
              <option key={stand.standId} value={String(stand.standId)}>
                {t('standOption', {
                  stand: stand.label,
                  price: formatMoney(stand.priceMinor, stand.currency, locale),
                  count: stand.capacity,
                })}
              </option>
            ))}
          </select>
        </Field>

        <Field
          id={qtyId}
          label={t('quantityLabel')}
          hint={t('quantityHint', { max: cappedMax })}
          error={qtyError}
          required
        >
          <select
            id={qtyId}
            name="quantity"
            required
            defaultValue={defaultQty}
            aria-invalid={Boolean(qtyError) || undefined}
            aria-describedby={fieldDescribedBy(qtyId, {
              hasHint: true,
              hasError: Boolean(qtyError),
            })}
            className={inputClasses(Boolean(qtyError))}
          >
            {quantityOptions.map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <p className="rr-prose text-base text-muted">
        {t('beforeCommitNote', { hours: claimWindowHours })}
      </p>

      <div>
        <SubmitButton variant="primary" pendingLabel={tActions('submitting')}>
          {tActions('submit')}
        </SubmitButton>
      </div>
    </form>
  );
}
