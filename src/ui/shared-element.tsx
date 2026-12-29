import { ViewTransition, type ReactNode } from 'react';

/**
 * Carries one drawing from the page being left to the page being opened, and does nothing else.
 * React ignores clicks and key presses while it prepares a transition, so an ordinary update on
 * the same page must never start one.
 */
export function SharedElement({ name, children }: { name: string; children: ReactNode }) {
  return (
    <ViewTransition name={name} default="none" share="auto">
      {children}
    </ViewTransition>
  );
}
