'use client';

import { startTransition, useRef, type ReactNode } from 'react';
import { useRouter } from '@/i18n/navigation';
import { useSyncedFormValues } from './use-synced-form-values';

/**
 * Progressively enhances a GET FilterForm so filter submissions run inside
 * React startTransition (enabling ViewTransition row slides) while staying
 * 100% functional without JavaScript. Never auto-submits on select change.
 */
export function SeasonFormEnhancer({
  values,
  children,
}: {
  values: Readonly<Record<string, string>>;
  children: ReactNode;
}) {
  const router = useRouter();
  const wrapperRef = useRef<HTMLDivElement>(null);
  useSyncedFormValues(wrapperRef, values);

  function handleSubmit(event: React.FormEvent<HTMLDivElement>) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    event.preventDefault();

    const data = new FormData(form);
    const params = new URLSearchParams();
    for (const [key, rawValue] of data.entries()) {
      if (typeof rawValue !== 'string') continue;
      const trimmed = rawValue.trim();
      if (trimmed.length === 0) continue;
      if (key === 'page' && trimmed === '1') continue;
      params.set(key, trimmed);
    }
    const qs = params.toString();
    const target = qs ? `/season?${qs}` : '/season';
    startTransition(() => {
      router.push(target);
    });
  }

  return (
    <div ref={wrapperRef} onSubmit={handleSubmit}>
      {children}
    </div>
  );
}
