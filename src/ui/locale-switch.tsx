'use client';

import {
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname } from '@/i18n/navigation';
import { routing, type Locale } from '@/i18n/routing';
import { GlobeIcon } from '@/ui/globe-icon';
import { LocalePopover } from '@/ui/locale-popover';
import { LOCALE_LABEL_KEY, computePopoverPosition } from '@/ui/locale-switch-helpers';
import {
  getUrlHashServerSnapshot,
  getUrlHashSnapshot,
  subscribeUrlHash,
} from '@/ui/url-hash';

function usesNativeAnchor(): boolean {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('anchor-name', '--rr-lang-anchor');
}

function positionPopover(
  trigger: HTMLButtonElement | null,
  popover: HTMLDivElement | null,
): void {
  if (!trigger || !popover || usesNativeAnchor()) return;
  const triggerRect = trigger.getBoundingClientRect();
  const popoverWidth = Math.max(184, popover.offsetWidth || 196);
  const { top, left } = computePopoverPosition(
    triggerRect,
    popoverWidth,
    window.innerWidth,
    window.innerHeight,
    8,
    10,
  );
  popover.style.top = `${top}px`;
  popover.style.left = `${left}px`;
  popover.style.right = 'auto';
}

function LocaleSwitchInner({
  pathname,
  query,
  hash,
  currentLocale,
  labels,
  ariaLabel,
  codeLabel,
  buttonAriaLabel,
}: {
  pathname: string;
  query: string;
  hash: string;
  currentLocale: string;
  labels: Record<Locale, string>;
  ariaLabel: string;
  codeLabel: string;
  buttonAriaLabel: string;
}) {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const popoverId = `rr-lang-${rawId}`;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const navigatingRef = useRef(false);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;
    const reposition = () => positionPopover(buttonRef.current, popover);
    const applyState = (open: boolean) => {
      setIsOpen(open);
      if (open) {
        navigatingRef.current = false;
        reposition();
        window.addEventListener('resize', reposition, { passive: true });
        window.addEventListener('scroll', reposition, { passive: true });
      } else {
        window.removeEventListener('resize', reposition);
        window.removeEventListener('scroll', reposition);
        if (navigatingRef.current) {
          navigatingRef.current = false;
          return;
        }
        const active = document.activeElement;
        if (!active || active === document.body || popover.contains(active)) {
          buttonRef.current?.focus({ preventScroll: true });
        }
      }
    };
    const onToggle = (event: Event) => applyState((event as ToggleEvent).newState === 'open');
    // The button works before React does, so the menu may already be open by now.
    if (popover.matches(':popover-open')) applyState(true);
    popover.addEventListener('toggle', onToggle);
    return () => {
      popover.removeEventListener('toggle', onToggle);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition);
    };
  }, []);

  function closeAndFocusTrigger(): void {
    popoverRef.current?.hidePopover?.();
    buttonRef.current?.focus({ preventScroll: true });
  }

  return (
    <div className="rr-lang-wrap">
      <button
        ref={buttonRef}
        type="button"
        popoverTarget={popoverId}
        aria-label={buttonAriaLabel}
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-controls={popoverId}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            popoverRef.current?.showPopover?.();
            popoverRef.current?.querySelector<HTMLAnchorElement>('a[href]')?.focus();
          }
        }}
        className="rr-lang-trigger inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[6px] border border-rule bg-transparent px-1.5 text-[max(16px,0.89rem)] font-medium whitespace-nowrap text-ink hover:border-field hover:bg-mist min-[480px]:gap-1.5 min-[480px]:px-2.5 min-[480px]:text-[max(16px,0.95rem)]"
      >
        <GlobeIcon />
        <span>{codeLabel}</span>
      </button>

      <LocalePopover
        popoverId={popoverId}
        popoverRef={popoverRef}
        pathname={pathname}
        query={query}
        hash={hash}
        currentLocale={currentLocale}
        labels={labels}
        ariaLabel={ariaLabel}
        onSelectCurrent={closeAndFocusTrigger}
        onNavigate={() => {
          navigatingRef.current = true;
        }}
      />
    </div>
  );
}

function LocaleSwitchClient({
  pathname,
  currentLocale,
  labels,
  ariaLabel,
  codeLabel,
  buttonAriaLabel,
}: {
  pathname: string;
  currentLocale: string;
  labels: Record<Locale, string>;
  ariaLabel: string;
  codeLabel: string;
  buttonAriaLabel: string;
}) {
  const searchParams = useSearchParams();
  const hash = useSyncExternalStore(
    subscribeUrlHash,
    getUrlHashSnapshot,
    getUrlHashServerSnapshot,
  );

  return (
    <LocaleSwitchInner
      pathname={pathname}
      query={searchParams.toString()}
      hash={hash}
      currentLocale={currentLocale}
      labels={labels}
      ariaLabel={ariaLabel}
      codeLabel={codeLabel}
      buttonAriaLabel={buttonAriaLabel}
    />
  );
}

export function LocaleSwitch({
  initialPathname = '/',
  initialSearch = '',
}: {
  initialPathname?: string;
  initialSearch?: string;
}) {
  const locale = useLocale();
  const clientPathname = usePathname();
  const pathname = clientPathname || initialPathname;
  const t = useTranslations('nav');
  const labels = Object.fromEntries(
    routing.locales.map((code) => [code, t(LOCALE_LABEL_KEY[code])]),
  ) as Record<Locale, string>;
  const ariaLabel = t('languageAria');
  const codeLabel = t('languageCode');
  const buttonAriaLabel = t('languageButton');

  return (
    <Suspense
      fallback={
        <LocaleSwitchInner
          pathname={pathname}
          query={initialSearch}
          hash=""
          currentLocale={locale}
          labels={labels}
          ariaLabel={ariaLabel}
          codeLabel={codeLabel}
          buttonAriaLabel={buttonAriaLabel}
        />
      }
    >
      <LocaleSwitchClient
        pathname={pathname}
        currentLocale={locale}
        labels={labels}
        ariaLabel={ariaLabel}
        codeLabel={codeLabel}
        buttonAriaLabel={buttonAriaLabel}
      />
    </Suspense>
  );
}
