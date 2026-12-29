'use client';

import { startTransition, useRef, type ReactNode } from 'react';
import { useRouter } from '@/i18n/navigation';
import { sanitizeTextInput } from '@/lib/cache-keys';
import { dropMismatchedRegion, type RegionPair } from '@/lib/region-match';
import { useFilterFormSync } from '@/ui/filter-form-sync';

/**
 * Progressively enhances a GET FilterForm so filter submissions run inside
 * React startTransition (enabling ViewTransition row slides) while staying
 * 100% functional without JavaScript. Never auto-submits on select change.
 */
export function SeasonFormEnhancer({
  values,
  navSignature,
  regions,
  children,
}: {
  values: Readonly<Record<string, string>>;
  navSignature?: string;
  regions?: readonly RegionPair[];
  children: ReactNode;
}) {
  const router = useRouter();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { markSubmittedAndNormalize } = useFilterFormSync({
    containerRef: wrapperRef,
    values,
    navSignature: navSignature ?? JSON.stringify(values),
    regions,
  });

  function handleSubmit(event: React.FormEvent<HTMLDivElement>) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    event.preventDefault();

    const data = new FormData(form);
    const params = new URLSearchParams();
    const country = sanitizeTextInput(String(data.get('country') ?? ''), 10);
    const rawRegion = sanitizeTextInput(String(data.get('region') ?? ''), 100);
    const validRegion = regions
      ? dropMismatchedRegion(country, rawRegion, regions)
      : rawRegion;
    const normalized: Record<string, string> = {};

    for (const [key, rawValue] of data.entries()) {
      if (typeof rawValue !== 'string') continue;
      const cleaned =
        key === 'q'
          ? sanitizeTextInput(rawValue, 100) ?? ''
          : key === 'region'
            ? validRegion ?? ''
            : rawValue.trim();
      if (Object.hasOwn(values, key)) normalized[key] = cleaned;
      if (cleaned.length === 0) continue;
      if (key === 'page' && cleaned === '1') continue;
      params.set(key, cleaned);
    }

    markSubmittedAndNormalize(normalized);
    const qs = params.toString();
    const target = qs ? `/season?${qs}` : '/season';
    startTransition(() => {
      router.push(target, { scroll: false });
    });
  }

  return (
    <div ref={wrapperRef} onSubmit={handleSubmit}>
      {children}
    </div>
  );
}
