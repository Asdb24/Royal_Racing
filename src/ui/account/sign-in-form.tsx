'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { signInAction } from '@/app/[locale]/(account)/_actions/auth-actions';
import { INITIAL_ACTION_STATE } from '@/app/[locale]/(account)/_actions/types';
import { Link } from '@/i18n/navigation';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { PasswordInput } from './password-input';
import { SubmitButton } from './submit-button';
import { useFormFocus } from './use-form-focus';

export function SignInForm({ nextPath }: { nextPath: string }) {
  const locale = useLocale();
  const t = useTranslations('account.signIn');
  const tShared = useTranslations('account.shared');
  const tErr = useTranslations('account.errors');
  const [state, formAction] = useActionState(signInAction, INITIAL_ACTION_STATE);
  const [email, setEmail] = useState(state.values?.email ?? '');
  const summaryRef = useFormFocus(state);

  const emailError = state.fieldErrors['signin-email'];
  const passwordError = state.fieldErrors['signin-password'];
  const verifyHref = nextPath
    ? `/verify?next=${encodeURIComponent(nextPath)}`
    : '/verify';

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

      {state.unverifiedEmail ? (
        <p className="text-sm">
          <Link
            href={verifyHref}
            className="inline-flex min-h-[44px] items-center font-medium text-ink underline hover:text-turf"
          >
            {tErr('emailNotVerifiedAction')}
          </Link>
        </p>
      ) : null}

      <p className="text-sm text-muted">{tShared('requiredHint')}</p>

      <Field
        id="signin-email"
        label={t('emailLabel')}
        error={emailError}
        required
      >
        <input
          id="signin-email"
          name="email"
          type="email"
          autoComplete="email"
          spellCheck={false}
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={fieldDescribedBy('signin-email', {
            hasError: Boolean(emailError),
          })}
          className={inputClasses(Boolean(emailError))}
        />
      </Field>

      <Field
        id="signin-password"
        label={t('passwordLabel')}
        error={passwordError}
        required
      >
        <PasswordInput
          id="signin-password"
          name="password"
          autoComplete="current-password"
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

      <p className="text-sm">
        <Link
          href="/forgot"
          className="inline-flex min-h-[44px] items-center text-ink underline hover:text-turf"
        >
          {t('forgotLink')}
        </Link>
      </p>
    </form>
  );
}
