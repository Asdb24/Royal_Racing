'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { signUpAction } from '@/app/[locale]/(account)/_actions/auth-actions';
import { INITIAL_ACTION_STATE } from '@/app/[locale]/(account)/_actions/types';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { PasswordInput } from './password-input';
import { SubmitButton } from './submit-button';
import { useFormFocus } from './use-form-focus';

export function SignUpForm({ nextPath }: { nextPath: string }) {
  const locale = useLocale();
  const t = useTranslations('account.signUp');
  const tShared = useTranslations('account.shared');
  const [state, formAction] = useActionState(signUpAction, INITIAL_ACTION_STATE);
  const [name, setName] = useState(state.values?.name ?? '');
  const [email, setEmail] = useState(state.values?.email ?? '');
  const summaryRef = useFormFocus(state);

  const nameError = state.fieldErrors['signup-name'];
  const emailError = state.fieldErrors['signup-email'];
  const passwordError = state.fieldErrors['signup-password'];

  return (
    <form action={formAction} noValidate className="mt-6 flex flex-col gap-5">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={nextPath} />

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />

      <p className="text-sm text-muted">{tShared('requiredHint')}</p>

      <Field
        id="signup-name"
        label={t('nameLabel')}
        error={nameError}
        required
      >
        <input
          id="signup-name"
          name="name"
          type="text"
          autoComplete="name"
          dir="auto"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={fieldDescribedBy('signup-name', {
            hasError: Boolean(nameError),
          })}
          className={inputClasses(Boolean(nameError))}
        />
      </Field>

      <Field
        id="signup-email"
        label={t('emailLabel')}
        error={emailError}
        required
      >
        <input
          id="signup-email"
          name="email"
          type="email"
          autoComplete="email"
          spellCheck={false}
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={fieldDescribedBy('signup-email', {
            hasError: Boolean(emailError),
          })}
          className={inputClasses(Boolean(emailError))}
        />
      </Field>

      <Field
        id="signup-password"
        label={t('passwordLabel')}
        hint={t('passwordHint')}
        error={passwordError}
        required
      >
        <PasswordInput
          id="signup-password"
          name="password"
          autoComplete="new-password"
          hasHint
          hasError={Boolean(passwordError)}
          showLabel={tShared('showPassword')}
          hideLabel={tShared('hidePassword')}
          showAriaLabel={tShared('showPasswordFor', { label: t('passwordLabel') })}
          hideAriaLabel={tShared('hidePasswordFor', { label: t('passwordLabel') })}
        />
      </Field>

      <div className="pt-1">
        <SubmitButton
          label={t('submit')}
          pendingLabel={tShared('working')}
          className="w-full"
        />
      </div>
    </form>
  );
}
