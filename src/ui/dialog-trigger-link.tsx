'use client';

import type { ComponentProps, KeyboardEvent, MouseEvent, ReactNode, Ref } from 'react';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';

export function isPlainPrimaryClick(
  event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * Opens a dialog that asks for a decision with the focus on its heading. By default the browser focuses
 * the first button, so a key held a little too long would confirm before the question was read.
 */
export function openDialogAtHeading(dialog: HTMLDialogElement | null): void {
  if (!dialog || dialog.open) return;
  dialog.showModal();
  dialog.querySelector<HTMLElement>('[data-dialog-heading]')?.focus();
}

/** Looks and works like a button that opens a dialog, and is still a link to the full page without JavaScript. */
export function DialogTriggerLink({
  href,
  onOpen,
  linkRef,
  children,
}: {
  href: ComponentProps<typeof Link>['href'];
  onOpen: () => void;
  linkRef?: Ref<HTMLAnchorElement>;
  children: ReactNode;
}) {
  return (
    <Link
      ref={linkRef}
      href={href}
      aria-haspopup="dialog"
      className={buttonClasses('quiet')}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        if (!isPlainPrimaryClick(event)) return;
        event.preventDefault();
        onOpen();
      }}
      onKeyDown={(event: KeyboardEvent<HTMLAnchorElement>) => {
        if (event.key !== ' ' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
        event.preventDefault();
        if (!event.repeat) onOpen();
      }}
    >
      {children}
    </Link>
  );
}
