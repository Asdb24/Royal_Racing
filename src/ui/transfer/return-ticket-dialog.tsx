'use client';

import { useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { DialogTriggerLink, openDialogAtHeading } from '@/ui/dialog-trigger-link';
import { ReturnTicketForm } from './return-ticket-form';
import styles from './transfer.module.css';

export interface ReturnTicketDialogProps {
  ticketCode: string;
  locale: Locale;
  onReturned?: (message: string) => void;
}

export function ReturnTicketDialog({
  ticketCode,
  locale,
  onReturned,
}: ReturnTicketDialogProps) {
  const t = useTranslations('transfer');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const triggerRef = useRef<HTMLAnchorElement | null>(null);
  const pendingRef = useRef(false);
  const titleId = `return-ticket-title-${ticketCode}`;
  const descId = `return-ticket-desc-${ticketCode}`;
  const href = `/tickets/${encodeURIComponent(ticketCode)}/return`;

  const handlePendingChange = useCallback((pending: boolean) => {
    pendingRef.current = pending;
  }, []);

  const closeDialog = useCallback(() => {
    if (pendingRef.current) return;
    dialogRef.current?.close();
    triggerRef.current?.focus();
  }, []);

  const handleReturned = useCallback(
    (message: string) => {
      dialogRef.current?.close();
      onReturned?.(message);
    },
    [onReturned],
  );

  return (
    <>
      <DialogTriggerLink linkRef={triggerRef} href={href} onOpen={() => openDialogAtHeading(dialogRef.current)}>
        {t('returnToSender')}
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
        className={`${styles.dialogPanel} m-auto w-[min(520px,calc(100vw-32px))] rounded-[8px] border-2 border-ink bg-surface p-0 text-ink`}
      >
        <div className="space-y-4 p-4 min-[480px]:p-6">
          <h3 id={titleId} data-dialog-heading="" tabIndex={-1} className="text-[1.4rem] font-semibold text-ink">
            {t('returnToSender')}
          </h3>
          <ReturnTicketForm
            ticketCode={ticketCode}
            locale={locale}
            descriptionId={descId}
            onCancel={closeDialog}
            onReturned={handleReturned}
            onPendingChange={handlePendingChange}
          />
        </div>
      </dialog>
    </>
  );
}
