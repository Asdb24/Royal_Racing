import type { ReactNode } from 'react';

/** Says why a demo visitor cannot use the controls next to it. */
export function DemoBlockedNote({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink">
      {children}
    </p>
  );
}
