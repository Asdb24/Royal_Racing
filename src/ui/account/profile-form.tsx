'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { updateProfileAction } from '@/app/[locale]/(account)/_actions/profile-actions';
import { INITIAL_ACTION_STATE } from '@/app/[locale]/(account)/_actions/types';
import type { Locale } from '@/i18n/routing';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { SubmitButton } from './submit-button';
import { useFormFocus } from './use-form-focus';

export interface ProfileFormProps {
  initialName: string;
  email: string;
  emailVerified: boolean;
  initialMailLocale: Locale;
}

export function ProfileForm({
  initialName,
  email,
  emailVerified,
  initialMailLocale,
}: ProfileFormProps) {
  const locale = useLocale();
  const t = useTranslations('account.profile');
  const tShared = useTranslations('account.shared');
  const [state, formAction] = useActionState(
    updateProfileAction,
    INITIAL_ACTION_STATE,
  );
  const [name, setName] = useState(state.values?.name ?? initialName);
  const [mailLocale, setMailLocale] = useState<string>(
    state.values?.mailLocale ?? initialMailLocale,
  );
  const summaryRef = useFormFocus(state);
  const nameError = state.fieldErrors['profile-name'];

  return (
    <form action={formAction} noValidate className="mt-5 flex flex-col gap-5">
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />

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
        id="profile-name"
        label={t('nameLabel')}
        error={nameError}
        required
      >
        <input
          id="profile-name"
          name="name"
          type="text"
          autoComplete="name"
          dir="auto"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={fieldDescribedBy('profile-name', {
            hasError: Boolean(nameError),
          })}
          className={inputClasses(Boolean(nameError))}
        />
      </Field>

      <div className="flex flex-col gap-1.5 border-y border-rule py-4">
        <p className="text-base font-medium text-ink">{t('emailLabel')}</p>
        <p className="break-words text-base text-ink">{email}</p>
        <p className="text-sm text-muted">
          {emailVerified ? t('emailVerifiedLabel') : t('emailUnverifiedLabel')}
          {' · '}
          {t('emailReadOnlyNote')}
        </p>
      </div>

      <Field
        id="profile-mail-locale"
        label={t('mailLanguageLabel')}
        hint={t('mailLanguageHint')}
        required
      >
        <select
          id="profile-mail-locale"
          name="mailLocale"
          autoComplete="language"
          value={mailLocale}
          onChange={(event) => setMailLocale(event.target.value)}
          aria-describedby={fieldDescribedBy('profile-mail-locale', {
            hasHint: true,
          })}
          className={inputClasses(false)}
        >
          <option value="en">{t('langEn')}</option>
          <option value="ja">{t('langJa')}</option>
          <option value="vi">{t('langVi')}</option>
        </select>
      </Field>

      <div>
        <SubmitButton
          label={t('saveProfile')}
          pendingLabel={tShared('working')}
        />
      </div>
    </form>
  );
}
