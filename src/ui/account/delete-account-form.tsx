'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { deleteAccountAction } from '@/app/[locale]/(account)/_actions/profile-actions';
import { INITIAL_ACTION_STATE } from '@/app/[locale]/(account)/_actions/types';
import { Field } from '@/ui/field';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { PasswordInput } from './password-input';
import { SubmitButton } from './submit-button';
import { useFormFocus } from './use-form-focus';

export function DeleteAccountForm() {
  const locale = useLocale();
  const t = useTranslations('account.profile');
  const tShared = useTranslations('account.shared');
  const [state, formAction] = useActionState(
    deleteAccountAction,
    INITIAL_ACTION_STATE,
  );
  const [confirmed, setConfirmed] = useState(state.values?.confirmDelete === '1');
  const summaryRef = useFormFocus(state);
  const passwordError = state.fieldErrors['delete-password'];
  const confirmError = state.fieldErrors['delete-confirm'];

  return (
    <form action={formAction} noValidate className="mt-5 flex flex-col gap-5">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />

      <dl className="divide-y divide-rule border-y border-rule text-sm">
        <div className="py-3">
          <dt className="font-semibold text-finish">
            {t('deleteWhatLostTitle')}
          </dt>
          <dd className="mt-1 text-ink">{t('deleteWhatLostBody')}</dd>
        </div>
        <div className="py-3">
          <dt className="font-semibold text-ink">
            {t('deleteWhatKeptTitle')}
          </dt>
          <dd className="mt-1 text-muted">{t('deleteWhatKeptBody')}</dd>
        </div>
      </dl>

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <p className="text-sm text-muted">{tShared('requiredHint')}</p>

      <Field
        id="delete-password"
        label={t('deletePasswordLabel')}
        error={passwordError}
        required
      >
        <PasswordInput
          id="delete-password"
          name="password"
          autoComplete="current-password"
          hasError={Boolean(passwordError)}
          showLabel={tShared('showPassword')}
          hideLabel={tShared('hidePassword')}
          showAriaLabel={tShared('showPasswordFor', {
            label: t('deletePasswordLabel'),
          })}
          hideAriaLabel={tShared('hidePasswordFor', {
            label: t('deletePasswordLabel'),
          })}
        />
      </Field>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="delete-confirm"
          className="flex min-h-[44px] w-fit cursor-pointer items-center gap-3 text-base text-ink"
        >
          <input
            id="delete-confirm"
            type="checkbox"
            name="confirmDelete"
            required
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            aria-invalid={confirmError ? true : undefined}
            aria-describedby={confirmError ? 'delete-confirm-error' : undefined}
            className="h-5 w-5 shrink-0 accent-ink"
          />
          <span>{t('deleteConfirmLabel')}</span>
        </label>
        {confirmError ? (
          <p
            id="delete-confirm-error"
            className="text-sm font-medium text-finish"
          >
            {confirmError}
          </p>
        ) : null}
      </div>

      <div>
        <SubmitButton
          label={t('deleteSubmit')}
          pendingLabel={tShared('working')}
          variant="danger"
        />
      </div>
    </form>
  );
}
