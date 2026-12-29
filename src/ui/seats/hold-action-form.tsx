'use client';

import styles from './hold-bar.module.css';

export interface HoldActionFormProps {
  /** Runs when the page has no script yet; `onRun` takes over once it has. */
  action: (formData: FormData) => Promise<void>;
  orderId: number;
  locale: string;
  returnTo: string;
  disabled: boolean;
  running: boolean;
  onRun: () => void;
  label: string;
}

export function HoldActionForm({ action, orderId, locale, returnTo, disabled, running, onRun, label }: HoldActionFormProps) {
  return (
    <form
      action={action}
      onSubmit={(ev) => {
        ev.preventDefault();
        onRun();
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="orderId" value={String(orderId)} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <button type="submit" disabled={disabled} aria-busy={running ? 'true' : undefined} className={styles.holdBarSecondary}>
        {label}
      </button>
    </form>
  );
}
