'use client';

import { useActionState, useState, type MouseEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  demoSignInAction,
  type DemoActionState,
} from '@/app/[locale]/(account)/_actions/demo-actions';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary } from '@/ui/form-error';

export interface DemoCurrentSession {
  isDemo: boolean;
  name: string;
  email: string;
}

const INITIAL_DEMO_STATE: DemoActionState = {
  status: 'idle',
  error: null,
  message: '',
};

const ROLES = ['customer', 'gate', 'admin'] as const;
const CONFIRM_ID = 'demo-confirm-replace';

function RealSessionNotice({
  session,
  hasConfirmError,
  confirmErrorMessage,
}: {
  session: DemoCurrentSession;
  hasConfirmError: boolean;
  confirmErrorMessage?: string;
}) {
  const t = useTranslations('demo');

  return (
    <div className="mt-5 rounded-[6px] border-2 border-ink bg-mist p-5 text-base text-ink">
      <h3 className="text-[1.15rem] font-semibold text-ink">
        {t('realSessionHeading')}
      </h3>
      <p className="mt-2 text-base text-ink">
        {t('realSessionBody', { name: session.name, email: session.email })}
      </p>
      <div className="mt-4">
        <Link href="/account" className={buttonClasses('quiet')}>
          {t('goToAccountLink')}
        </Link>
      </div>
      <div className="mt-5">
        <label
          htmlFor={CONFIRM_ID}
          className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-[6px] bg-surface px-3.5 py-2.5 text-base text-ink ${hasConfirmError ? 'border-2 border-finish' : 'border border-field'}`}
        >
          <input
            id={CONFIRM_ID}
            type="checkbox"
            name="confirmReplace"
            value="yes"
            required
            aria-invalid={hasConfirmError || undefined}
            aria-describedby={hasConfirmError ? `${CONFIRM_ID}-error` : undefined}
            className="h-5 w-5 shrink-0 accent-turf"
          />
          <span>{t('confirmReplaceLabel')}</span>
        </label>
        {hasConfirmError && confirmErrorMessage ? (
          <p id={`${CONFIRM_ID}-error`} className="mt-1.5 text-sm font-medium text-finish">
            {confirmErrorMessage}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function DemoRolePicker({
  nextPath = '',
  compact = false,
  currentSession = null,
}: {
  nextPath?: string;
  compact?: boolean;
  currentSession?: DemoCurrentSession | null;
}) {
  const locale = useLocale();
  const t = useTranslations('demo');
  const [state, formAction, isPending] = useActionState(demoSignInAction, INITIAL_DEMO_STATE);
  const [pendingRole, setPendingRole] = useState<(typeof ROLES)[number] | null>(null);

  const isConfirmError = state.status === 'error' && state.error === 'CONFIRM_REPLACE_REQUIRED';
  const errors = state.status === 'error' && state.message
    ? [{ fieldId: isConfirmError ? CONFIRM_ID : undefined, message: state.message }]
    : [];

  function handleRoleClick(
    event: MouseEvent<HTMLButtonElement>,
    role: (typeof ROLES)[number],
  ): void {
    if (isPending) {
      event.preventDefault();
      return;
    }
    setPendingRole(role);
  }

  return (
    <section
      aria-labelledby={compact ? 'demo-picker-compact-heading' : 'demo-picker-heading'}
      className={compact ? 'mt-8 border-t border-rule pt-6' : 'mt-8'}
    >
      {compact ? (
        <>
          <h2
            id="demo-picker-compact-heading"
            className="text-[1.25rem] font-semibold text-ink"
          >
            {t('compactHeading')}
          </h2>
          <p className="mt-1 text-base text-muted">{t('compactIntro')}</p>
        </>
      ) : (
        <h2 id="demo-picker-heading" className="sr-only">
          {t('pickerHeading')}
        </h2>
      )}

      <div className="mt-4">
        <FormErrorSummary
          title={t('errorTitle')}
          errors={errors}
          fieldLabels={isConfirmError ? { [CONFIRM_ID]: t('confirmReplaceLabel') } : undefined}
        />
      </div>

      <form
        action={formAction}
        onSubmit={(event) => { if (isPending) event.preventDefault(); }}
        noValidate
      >
        <input type="hidden" name="locale" value={locale} />
        {nextPath ? <input type="hidden" name="next" value={nextPath} /> : null}

        {currentSession && !currentSession.isDemo ? (
          <RealSessionNotice
            session={currentSession}
            hasConfirmError={isConfirmError}
            confirmErrorMessage={isConfirmError ? state.message : undefined}
          />
        ) : null}

        {currentSession && currentSession.isDemo ? (
          <p className="mt-4 rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink">
            {t('demoSessionNote')}
          </p>
        ) : null}

        <ul
          className={
            compact
              ? 'mt-4 grid list-none grid-cols-1 gap-3 p-0'
              : 'mt-5 grid list-none grid-cols-1 gap-5 p-0 min-[760px]:grid-cols-3'
          }
        >
          {ROLES.map((role) => {
            const active = isPending && pendingRole === role;
            return (
              <li
                key={role}
                className="flex flex-col justify-between gap-4 rounded-[6px] border border-rule bg-surface p-5"
              >
                <div className="min-w-0">
                  <h3 className="text-[1.15rem] font-semibold text-ink">
                    {t(`roles.${role}.label`)}
                  </h3>
                  <p className="mt-2 text-base text-muted">
                    {t(`roles.${role}.description`)}
                  </p>
                </div>
                <button
                  type="submit"
                  name="role"
                  value={role}
                  aria-disabled={isPending || undefined}
                  aria-busy={active || undefined}
                  onClick={(event) => handleRoleClick(event, role)}
                  className={`${buttonClasses(role === 'customer' ? 'primary' : 'quiet')} w-full${isPending ? ' cursor-wait' : ''}`}
                >
                  {active ? t('working') : t(`roles.${role}.cta`)}
                </button>
              </li>
            );
          })}
        </ul>
      </form>
    </section>
  );
}
