'use client';

import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import type { KeyboardEvent, RefObject } from 'react';
import { routing, type Locale } from '@/i18n/routing';
import { buildLocaleHref, isPlainClick, recordLocaleSwitch } from '@/ui/locale-switch-helpers';

function CheckMark() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="ml-auto shrink-0"
    >
      <path
        d="M3 8.5L6.5 12L13 4.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function handlePopoverArrowKeys(
  event: KeyboardEvent<HTMLDivElement>,
  popover: HTMLDivElement | null,
): void {
  if (!popover) return;
  const links = Array.from(popover.querySelectorAll<HTMLAnchorElement>('a[href]'));
  if (links.length === 0) return;
  const activeIndex = links.indexOf(document.activeElement as HTMLAnchorElement);

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    links[activeIndex < 0 ? 0 : (activeIndex + 1) % links.length]?.focus();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    links[activeIndex < 0 ? links.length - 1 : (activeIndex - 1 + links.length) % links.length]?.focus();
  } else if (event.key === 'Home') {
    event.preventDefault();
    links[0]?.focus();
  } else if (event.key === 'End') {
    event.preventDefault();
    links[links.length - 1]?.focus();
  }
}

export function LocalePopover({
  popoverId,
  popoverRef,
  pathname,
  query,
  hash,
  currentLocale,
  labels,
  ariaLabel,
  onSelectCurrent,
  onNavigate,
}: {
  popoverId: string;
  popoverRef: RefObject<HTMLDivElement | null>;
  pathname: string;
  query: string;
  hash: string;
  currentLocale: string;
  labels: Record<Locale, string>;
  ariaLabel: string;
  onSelectCurrent: () => void;
  onNavigate?: () => void;
}) {
  const router = useRouter();

  return (
    <div
      ref={popoverRef}
      id={popoverId}
      popover="auto"
      role="group"
      aria-label={ariaLabel}
      onKeyDown={(event) => handlePopoverArrowKeys(event, popoverRef.current)}
      className="rr-lang-popover"
    >
      <ul className="m-0 list-none p-1.5">
        {routing.locales.map((targetLocale) => {
          const isCurrent = targetLocale === currentLocale;
          return (
            <li key={targetLocale}>
              <NextLink
                href={buildLocaleHref(targetLocale, pathname, query, hash)}
                hrefLang={targetLocale}
                lang={targetLocale}
                scroll={false}
                aria-current={isCurrent ? 'page' : undefined}
                transitionTypes={isCurrent ? undefined : ['locale-switch']}
                onClick={(event) => {
                  if (isCurrent) {
                    event.preventDefault();
                    onSelectCurrent();
                    return;
                  }
                  if (!isPlainClick(event)) return;
                  const targetPath = buildLocaleHref(targetLocale, pathname, query, '');
                  const liveHash = window.location.hash;
                  recordLocaleSwitch(targetPath);
                  onNavigate?.();
                  popoverRef.current?.hidePopover?.();
                  if (liveHash !== hash) {
                    event.preventDefault();
                    router.push(`${targetPath}${liveHash}`, { scroll: false });
                  }
                }}
                className={
                  isCurrent
                    ? 'flex min-h-[44px] min-w-[44px] items-center gap-3 rounded-[4px] bg-mist px-3 py-2 text-base font-semibold whitespace-nowrap text-ink no-underline transition-[background-color,transform] duration-100 hover:bg-mist active:scale-[0.98]'
                    : 'flex min-h-[44px] min-w-[44px] items-center gap-3 rounded-[4px] px-3 py-2 text-base font-normal whitespace-nowrap text-ink no-underline transition-[background-color,transform] duration-100 hover:bg-mist active:scale-[0.98]'
                }
              >
                <span>{labels[targetLocale]}</span>
                {isCurrent ? <CheckMark /> : null}
              </NextLink>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
