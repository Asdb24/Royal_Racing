'use client';

import { useActionState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { resetPasswordAction } from '@/app/[locale]/(account)/_actions/auth-actions';
import { INITIAL_ACTION_STATE } from '@/app/[locale]/(account)/_actions/types';
import { Field } from '@/ui/field';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { PasswordInput } from './password-input';
import { SubmitButton } from './submit-button';
import { useFormFocus } from './use-form-focus';

export function ResetForm({ token }: { token: string }) {
  const locale = useLocale();
  const t = useTranslations('account.reset');
  const tShared = useTranslations('account.shared');
  const [state, formAction] = useActionState(
    resetPasswordAction,
    INITIAL_ACTION_STATE,
  );
  const summaryRef = useFormFocus(state);
  const passwordError = state.fieldErrors['reset-password'];

  return (
    <form action={formAction} noValidate className="mt-6 flex flex-col gap-5">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="token" value={token} />

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <p className="text-sm text-muted">{tShared('requiredHint')}</p>

      <Field
        id="reset-password"
        label={t('newPasswordLabel')}
        hint={t('passwordHint')}
        error={passwordError}
        required
      >
        <PasswordInput
          id="reset-password"
          name="newPassword"
          autoComplete="new-password"
          hasHint
          hasError={Boolean(passwordError)}
          showLabel={tShared('showPassword')}
          hideLabel={tShared('hidePassword')}
          showAriaLabel={tShared('showPasswordFor', { label: t('newPasswordLabel') })}
          hideAriaLabel={tShared('hidePasswordFor', { label: t('newPasswordLabel') })}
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
