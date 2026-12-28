'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { LOCALE_SWITCH_FLAG } from '@/ui/locale-switch';

function hasLocaleSwitchFlag(): boolean {
  try {
    return window.sessionStorage.getItem(LOCALE_SWITCH_FLAG) === '1';
  } catch {
    return false;
  }
}

function clearLocaleSwitchFlag(): void {
  try {
    window.sessionStorage.removeItem(LOCALE_SWITCH_FLAG);
  } catch {
    // sessionStorage may be unavailable in restricted contexts
  }
}

export function RouteAnnouncer() {
  const pathname = usePathname();
  const t = useTranslations('announcer');
  const isFirstRender = useRef(true);
  const previousPath = useRef(pathname);
  const pendingLocaleFocus = useRef(false);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      previousPath.current = pathname;
      if (hasLocaleSwitchFlag()) {
        pendingLocaleFocus.current = true;
      } else {
        return;
      }
    } else if (previousPath.current === pathname && !pendingLocaleFocus.current) {
      return;
    } else {
      previousPath.current = pathname;
    }

    let cancelled = false;
    let rafId = 0;
    let attempts = 0;

    const focusAndAnnounce = () => {
      if (cancelled) return;
      const heading = document.querySelector<HTMLElement>('main h1');
      const main = document.getElementById('main');
      const target = heading ?? main;
      const pageLabel =
        heading?.textContent?.trim() ||
        document.title.split('—')[0]?.trim() ||
        document.title.trim();

      if (!pageLabel && attempts < 10) {
        attempts += 1;
        rafId = window.requestAnimationFrame(focusAndAnnounce);
        return;
      }

      if (pendingLocaleFocus.current) {
        pendingLocaleFocus.current = false;
        clearLocaleSwitchFlag();
      }

      if (target) {
        if (!target.hasAttribute('tabindex')) {
          target.setAttribute('tabindex', '-1');
        }
        target.focus({ preventScroll: false });
      }

      if (pageLabel) {
        setAnnouncement('');
        rafId = window.requestAnimationFrame(() => {
          if (!cancelled) {
            setAnnouncement(t('navigatedTo', { page: pageLabel }));
          }
        });
      }
    };

    rafId = window.requestAnimationFrame(focusAndAnnounce);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [pathname, t]);

  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      {announcement}
    </div>
  );
}
