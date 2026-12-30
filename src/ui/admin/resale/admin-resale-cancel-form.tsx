'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { cancelAdminResaleListingAction } from '@/app/[locale]/admin/_actions/resale-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { AdminSubmitButton } from '../admin-submit-button';

export interface AdminResaleCancelFormProps {
  listingId: number;
  sellerOrderCode: string;
}

export function AdminResaleCancelForm({
  listingId,
  sellerOrderCode,
}: AdminResaleCancelFormProps) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.resale.cancelPage');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    cancelAdminResaleListingAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const lastAttemptRef = useRef(0);

  useEffect(() => {
    if (state.status === 'error' && state.attemptId !== lastAttemptRef.current) {
      lastAttemptRef.current = state.attemptId;
      summaryRef.current?.focus();
    }
  }, [state]);

  const noteId = 'admin-resale-cancel-note';
  const noteLabel = t('noteLabel');
  const noteError = state.fieldErrors[noteId];

  return (
    <div className="space-y-5">
      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{ [noteId]: noteLabel }}
      />

      <form
        key={state.attemptId}
        action={formAction}
        noValidate
        className="flex flex-col gap-5 rounded-[6px] border border-rule bg-surface p-5"
      >
        <KeepEarlyInput />
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="listingId" value={String(listingId)} />
        <input type="hidden" name="sellerOrderCode" value={sellerOrderCode} />

        <p className="text-base text-ink">{t('consequence')}</p>
        <p className="text-sm text-muted">{tShared('requiredHint')}</p>

        <Field id={noteId} label={noteLabel} hint={t('noteHint')} error={noteError} required>
          <textarea
            id={noteId}
            name="note"
            required
            rows={3}
            maxLength={500}
            defaultValue={state.values?.note ?? ''}
            aria-invalid={Boolean(noteError) || undefined}
            aria-describedby={fieldDescribedBy(noteId, {
              hasHint: true,
              hasError: Boolean(noteError),
            })}
            className={`${inputClasses(Boolean(noteError))} min-h-[96px]`}
          />
        </Field>

        <div className="flex flex-col gap-3 min-[640px]:flex-row min-[640px]:flex-wrap">
          <AdminSubmitButton
            label={t('submitButton')}
            pendingLabel={tShared('working')}
            variant="danger"
          />
          <Link href="/admin/resale" className={buttonClasses('quiet')}>
            {t('keepButton')}
          </Link>
        </div>
      </form>
    </div>
  );
}
