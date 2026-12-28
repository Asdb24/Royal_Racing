import { ViewTransition } from 'react';

export function PageTransition({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition
      enter={{
        'nav-forward': 'nav-forward',
        'nav-back': 'nav-back',
        'locale-switch': 'locale-switch',
        default: 'none',
      }}
      exit={{
        'nav-forward': 'nav-forward',
        'nav-back': 'nav-back',
        'locale-switch': 'locale-switch',
        default: 'none',
      }}
      default="none"
    >
      {children}
    </ViewTransition>
  );
}
