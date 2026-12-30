'use client';

import { useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { DialogTriggerLink } from '@/ui/dialog-trigger-link';
import { SendTransferForm } from './send-transfer-form';
import styles from './transfer.module.css';

export interface SendTransferDialogProps {
  ticketCode: string;
  locale: Locale;
  viewerIsDemo: boolean;
  viewerEmailVerified: boolean;
  orderCode?: string;
  onSent?: (message: string) => void;
}

export function SendTransferDialog({
  ticketCode,
  locale,
  viewerIsDemo,
  viewerEmailVerified,
  orderCode,
  onSent,
}: SendTransferDialogProps) {
  const t = useTranslations('transfer');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const triggerRef = useRef<HTMLAnchorElement | null>(null);
  const titleId = `send-transfer-title-${ticketCode}`;
  const descId = `send-transfer-desc-${ticketCode}`;
  const href = `/tickets/${encodeURIComponent(ticketCode)}/transfer`;

  const closeDialog = useCallback(() => {
    dialogRef.current?.close();
    triggerRef.current?.focus();
  }, []);

  const handleSuccess = useCallback(
    (message: string) => {
      dialogRef.current?.close();
      onSent?.(message);
    },
    [onSent],
  );

  if (!viewerEmailVerified) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[max(16px,0.9rem)] text-muted">{t('unverifiedNote')}</span>
        <Link href="/verify" className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf">
          {t('verifyEmailLink')}
        </Link>
      </div>
    );
  }

  return (
    <>
      <DialogTriggerLink linkRef={triggerRef} href={href} onOpen={() => dialogRef.current?.showModal()}>
        {t('action')}
      </DialogTriggerLink>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        aria-describedby={descId}
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}
        className={`${styles.dialogPanel} m-auto w-[min(540px,calc(100vw-32px))] rounded-[8px] border-2 border-ink bg-surface p-0 text-ink`}
      >
        <div className="space-y-4 p-6">
          <h3 id={titleId} className="text-[1.4rem] font-semibold text-ink">
            {t('dialogTitle')}
          </h3>
          <SendTransferForm
            ticketCode={ticketCode}
            locale={locale}
            viewerIsDemo={viewerIsDemo}
            orderCode={orderCode}
            descriptionId={descId}
            onCancel={closeDialog}
            onSuccess={handleSuccess}
          />
        </div>
      </dialog>
    </>
  );
}
