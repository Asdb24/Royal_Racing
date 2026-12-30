'use client';

import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import type { StandCode } from '@/ui/seats/types';
import { formatLabel, getWaitlistLabels } from './labels';
import { PendingSubmitButton } from './pending-submit-button';
import type { WaitlistFormActionState } from './types';
import { useWaitlistFormFocus } from './use-waitlist-form-focus';

export interface WaitlistJoinFormProps {
  raceDayId: number;
  standId: number;
  standCode: StandCode;
  slug: string;
  locale: Locale;
  maxTickets: number;
  viewerState: 'guest' | 'unverified' | 'verified';
  viewerIsDemo: boolean;
  signInBasePath: string;
  verifyHref: string;
  state: WaitlistFormActionState;
  formAction: (formData: FormData) => void;
}

export function WaitlistJoinForm({
  raceDayId,
  standId,
  standCode,
  slug,
  locale,
  maxTickets,
  viewerState,
  viewerIsDemo,
  signInBasePath,
  verifyHref,
  state,
  formAction,
}: WaitlistJoinFormProps) {
  const labels = getWaitlistLabels(locale);
  const summaryRef = useWaitlistFormFocus(state);
  const fieldId = 'waitlist-quantity';
  const qtyError = state.fieldErrors[fieldId];
  const cappedMax = Math.max(1, maxTickets);
  const options = Array.from({ length: cappedMax }, (_, i) => i + 1);
  const defaultQty = state.values?.quantity ?? '1';
  const signInHref = `/sign-in?next=${encodeURIComponent(`${signInBasePath}?stand=${standCode}`)}`;

  if (viewerState === 'guest') {
    return (
      <div className="space-y-3 border-t border-rule pt-4">
        <p className="rr-prose text-base text-ink">{labels.guestNotice}</p>
        <Link href={signInHref} className={buttonClasses('primary')}>
          {labels.guestSignIn}
        </Link>
      </div>
    );
  }

  if (viewerState === 'unverified') {
    return (
      <div className="space-y-3 border-t border-rule pt-4">
        <p className="rr-prose text-base text-finish">{labels.unverifiedNotice}</p>
        <a href={verifyHref} className={buttonClasses('primary')}>
          {labels.verifyAction}
        </a>
      </div>
    );
  }

  return (
    <form
      key={state.attemptId}
      action={formAction}
      noValidate
      className="space-y-4 border-t border-rule pt-4"
    >
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="raceDayId" value={String(raceDayId)} />
      <input type="hidden" name="standId" value={String(standId)} />

      <FormErrorSummary
        title={labels.errorSummaryTitle}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{ [fieldId]: labels.quantityLabel }}
      />

      <Field
        id={fieldId}
        label={labels.quantityLabel}
        hint={formatLabel(labels.quantityHint, { max: cappedMax })}
        error={qtyError}
        required
      >
        <select
          id={fieldId}
          name="quantity"
          required
          defaultValue={defaultQty}
          aria-invalid={Boolean(qtyError) || undefined}
          aria-describedby={fieldDescribedBy(fieldId, {
            hasHint: true,
            hasError: Boolean(qtyError),
          })}
          className={inputClasses(Boolean(qtyError))}
        >
          {options.map((n) => (
            <option key={n} value={String(n)}>
              {n}
            </option>
          ))}
        </select>
      </Field>

      <p className="rr-prose text-[max(16px,0.9rem)] text-muted">{labels.beforeJoinNote}</p>

      <PendingSubmitButton label={labels.joinButton} pendingLabel={labels.working} />

      {viewerIsDemo ? (
        <p className="rr-prose text-[max(16px,0.9rem)] text-muted">{labels.demoNote}</p>
      ) : null}
    </form>
  );
}
