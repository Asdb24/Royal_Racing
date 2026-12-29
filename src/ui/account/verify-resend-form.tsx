'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { resendVerificationAction } from '@/app/[locale]/(account)/_actions/auth-actions';
import { INITIAL_ACTION_STATE } from '@/app/[locale]/(account)/_actions/types';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { SubmitButton } from './submit-button';
import { useFormFocus } from './use-form-focus';

export function VerifyResendForm({ nextPath }: { nextPath: string }) {
  const locale = useLocale();
  const t = useTranslations('account.verify');
  const tShared = useTranslations('account.shared');
  const [state, formAction] = useActionState(
    resendVerificationAction,
    INITIAL_ACTION_STATE,
  );
  const [email, setEmail] = useState(state.values?.email ?? '');
  const summaryRef = useFormFocus(state);
  const emailError = state.fieldErrors['verify-email'];

  return (
    <form action={formAction} noValidate className="mt-4 flex flex-col gap-4">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={nextPath} />

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <FormStatusBanner attemptId={state.attemptId}
        message={state.status === 'success' ? state.message : undefined}
      />
      <p className="text-sm text-muted">{tShared('requiredHint')}</p>

      <Field
        id="verify-email"
        label={t('emailLabel')}
        error={emailError}
        required
      >
        <input
          id="verify-email"
          name="email"
          type="email"
          autoComplete="email"
          spellCheck={false}
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={fieldDescribedBy('verify-email', {
            hasError: Boolean(emailError),
          })}
          className={inputClasses(Boolean(emailError))}
        />
      </Field>

      <div>
        <SubmitButton
          label={t('resendSubmit')}
          pendingLabel={tShared('working')}
          variant="quiet"
          className="min-h-[48px] w-full"
        />
      </div>
    </form>
  );
}
