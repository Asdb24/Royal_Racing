'use client';

import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';
import styles from './hold-bar.module.css';

export interface HoldActionFormProps {
  /** Runs when the page has no script yet; `onRun` takes over once it has. */
  action: (formData: FormData) => Promise<void>;
  orderId: number;
  locale: string;
  returnTo: string;
  /** Something on the bar is being sent, so no other action may start. */
  busy: boolean;
  /** This form is the one being sent. */
  running: boolean;
  onRun: () => void;
  label: string;
}

export function HoldActionForm({ action, orderId, locale, returnTo, busy, running, onRun, label }: HoldActionFormProps) {
  return (
    <form
      action={action}
      onSubmit={guardFormSubmit(busy, (ev) => {
        ev.preventDefault();
        onRun();
      })}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="orderId" value={String(orderId)} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <SubmitButton variant="unstyled" pending={busy} aria-busy={running || undefined} className={styles.holdBarSecondary}>
        {label}
      </SubmitButton>
    </form>
  );
}
