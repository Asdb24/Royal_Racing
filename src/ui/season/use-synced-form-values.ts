import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Puts the applied filters back into the form after a client-side navigation: React ignores a changed
 * `defaultValue` on a select that is already on the page. The controls stay mounted, so focus is kept.
 */
export function useSyncedFormValues(
  containerRef: RefObject<HTMLElement | null>,
  values: Readonly<Record<string, string>>,
): void {
  const signature = JSON.stringify(values);
  const appliedRef = useRef(signature);

  useLayoutEffect(() => {
    if (appliedRef.current === signature) return;
    appliedRef.current = signature;
    const applied = JSON.parse(signature) as Record<string, string>;
    for (const [name, value] of Object.entries(applied)) {
      const control = containerRef.current?.querySelector(`[name="${name}"]`);
      if (control instanceof HTMLInputElement) control.value = value;
      if (control instanceof HTMLSelectElement) {
        control.value = value;
        if (control.selectedIndex === -1) control.value = '';
      }
    }
  }, [containerRef, signature]);
}
