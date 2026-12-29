'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { forgotPasswordAction } from '@/app/[locale]/(account)/_actions/auth-actions';
import { INITIAL_ACTION_STATE } from '@/app/[locale]/(account)/_actions/types';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { SubmitButton } from './submit-button';
import { useFormFocus } from './use-form-focus';

export function ForgotForm() {
  const locale = useLocale();
  const t = useTranslations('account.forgot');
  const tShared = useTranslations('account.shared');
  const [state, formAction] = useActionState(
    forgotPasswordAction,
    INITIAL_ACTION_STATE,
  );
  const [email, setEmail] = useState(state.values?.email ?? '');
  const summaryRef = useFormFocus(state);
  const emailError = state.fieldErrors['forgot-email'];

  return (
    <form action={formAction} noValidate className="mt-6 flex flex-col gap-5">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <FormStatusBanner attemptId={state.attemptId}
        message={
          state.status === 'success' && state.message
            ? `${t('sentTitle')}: ${state.message}`
            : undefined
        }
      />
      <p className="text-sm text-muted">{tShared('requiredHint')}</p>

      <Field
        id="forgot-email"
        label={t('emailLabel')}
        error={emailError}
        required
      >
        <input
          id="forgot-email"
          name="email"
          type="email"
          autoComplete="email"
          spellCheck={false}
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={fieldDescribedBy('forgot-email', {
            hasError: Boolean(emailError),
          })}
          className={inputClasses(Boolean(emailError))}
        />
      </Field>

      <div>
        <SubmitButton
          label={t('submit')}
          pendingLabel={tShared('working')}
          className="w-full"
        />
      </div>
    </form>
  );
}
