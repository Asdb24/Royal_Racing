'use client';

import { useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { DialogTriggerLink, openDialogAtHeading } from '@/ui/dialog-trigger-link';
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
  const pendingRef = useRef(false);
  const titleId = `send-transfer-title-${ticketCode}`;
  const descId = `send-transfer-desc-${ticketCode}`;
  const href = `/tickets/${encodeURIComponent(ticketCode)}/transfer`;

  const handlePendingChange = useCallback((pending: boolean) => {
    pendingRef.current = pending;
  }, []);

  const closeDialog = useCallback(() => {
    if (pendingRef.current) return;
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
      <DialogTriggerLink linkRef={triggerRef} href={href} onOpen={() => openDialogAtHeading(dialogRef.current)}>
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
        onKeyDown={(event) => {
          if (event.key === 'Escape' && pendingRef.current) event.preventDefault();
        }}
        className={`${styles.dialogPanel} m-auto w-[min(540px,calc(100vw-32px))] rounded-[8px] border-2 border-ink bg-surface p-0 text-ink`}
      >
        <div className="space-y-4 p-4 min-[480px]:p-6">
          <h3 id={titleId} data-dialog-heading="" tabIndex={-1} className="text-[1.4rem] font-semibold text-ink">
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
            onPendingChange={handlePendingChange}
          />
        </div>
      </dialog>
    </>
  );
}
