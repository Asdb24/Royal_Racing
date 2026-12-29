'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { changePasswordAction } from '@/app/[locale]/(account)/_actions/profile-actions';
import { INITIAL_ACTION_STATE } from '@/app/[locale]/(account)/_actions/types';
import { Field } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { PasswordInput } from './password-input';
import { SubmitButton } from './submit-button';
import { useFormFocus } from './use-form-focus';

export function ChangePasswordForm({
  initialSuccessMessage,
}: {
  initialSuccessMessage?: string;
}) {
  const locale = useLocale();
  const t = useTranslations('account.profile');
  const tShared = useTranslations('account.shared');
  const [state, formAction] = useActionState(
    changePasswordAction,
    INITIAL_ACTION_STATE,
  );
  const [revokeOthers, setRevokeOthers] = useState(
    state.values?.revokeOtherSessions !== '0',
  );
  const summaryRef = useFormFocus(state);
  const currentError = state.fieldErrors['current-password'];
  const newError = state.fieldErrors['new-password'];
  const statusMessage =
    state.status === 'success'
      ? state.message
      : state.status === 'idle'
        ? initialSuccessMessage
        : undefined;

  return (
    <form action={formAction} noValidate className="mt-5 flex flex-col gap-5">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <FormStatusBanner attemptId={state.attemptId} message={statusMessage} />
      <p className="text-sm text-muted">{tShared('requiredHint')}</p>

      <Field
        id="current-password"
        label={t('currentPasswordLabel')}
        error={currentError}
        required
      >
        <PasswordInput
          id="current-password"
          name="currentPassword"
          autoComplete="current-password"
          hasError={Boolean(currentError)}
          showLabel={tShared('showPassword')}
          hideLabel={tShared('hidePassword')}
          showAriaLabel={tShared('showPasswordFor', {
            label: t('currentPasswordLabel'),
          })}
          hideAriaLabel={tShared('hidePasswordFor', {
            label: t('currentPasswordLabel'),
          })}
        />
      </Field>

      <Field
        id="new-password"
        label={t('newPasswordLabel')}
        hint={t('newPasswordHint')}
        error={newError}
        required
      >
        <PasswordInput
          id="new-password"
          name="newPassword"
          autoComplete="new-password"
          hasHint
          hasError={Boolean(newError)}
          showLabel={tShared('showPassword')}
          hideLabel={tShared('hidePassword')}
          showAriaLabel={tShared('showPasswordFor', {
            label: t('newPasswordLabel'),
          })}
          hideAriaLabel={tShared('hidePasswordFor', {
            label: t('newPasswordLabel'),
          })}
        />
      </Field>

      <label
        htmlFor="revoke-other-sessions"
        className="flex min-h-[44px] w-fit cursor-pointer items-center gap-3 text-base text-ink"
      >
        <input
          id="revoke-other-sessions"
          type="checkbox"
          name="revokeOtherSessions"
          checked={revokeOthers}
          onChange={(event) => setRevokeOthers(event.target.checked)}
          className="h-5 w-5 shrink-0 accent-ink"
        />
        <span>{t('revokeOthersLabel')}</span>
      </label>

      <div>
        <SubmitButton
          label={t('changePasswordSubmit')}
          pendingLabel={tShared('working')}
        />
      </div>
    </form>
  );
}
