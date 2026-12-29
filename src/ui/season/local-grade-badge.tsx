'use client';

import { useEffect, useId, useRef, type FocusEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import {
  GradeTag,
  type PendingRaceGrade,
  type RaceGrade,
} from '@/ui/grade-tag';
import { classifyLocalGrade } from './season-display';

export interface LocalGradeBadgeProps {
  grade: RaceGrade | null;
  localGrade?: string | null;
  obstacle?: boolean;
  pendingGrade?: PendingRaceGrade | null;
  namespace: 'season' | 'raceDay';
  className?: string;
}

/** Someone arriving with the keyboard gets the explanation at once; a mouse user clicks for it. */
function openForKeyboard(button: HTMLButtonElement, popover: HTMLElement | null): void {
  if (!popover || typeof popover.showPopover !== 'function') return;
  if (!button.matches(':focus-visible') || popover.matches(':popover-open')) return;
  popover.showPopover({ source: button });
}

export function LocalGradeBadge({
  grade,
  localGrade = null,
  obstacle = false,
  pendingGrade = null,
  namespace,
  className,
}: LocalGradeBadgeProps) {
  const t = useTranslations(namespace);
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLSpanElement>(null);
  const trimmedLocal = localGrade?.trim() ?? '';

  // React drops focus events while a page transition starts, and before the page has loaded.
  useEffect(() => {
    const button = buttonRef.current;
    if (!button) return;
    const open = () => openForKeyboard(button, popoverRef.current);
    if (document.activeElement === button) open();
    button.addEventListener('focus', open);
    return () => button.removeEventListener('focus', open);
  }, []);

  if (grade !== null || trimmedLocal.length === 0) {
    return (
      <GradeTag
        grade={grade}
        localGrade={localGrade}
        obstacle={obstacle}
        pendingGrade={pendingGrade}
        className={className}
      />
    );
  }

  const popoverId = `rr-lg-${rawId}`;
  const hasJapanese = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(trimmedLocal);
  const localLang = hasJapanese ? 'ja' : undefined;
  const family = classifyLocalGrade(trimmedLocal);
  const explanation = t(`localGrades.families.${family}`);
  const explainAria = t('localGrades.explainAria', { grade: trimmedLocal });

  function handleBlur(event: FocusEvent<HTMLElement>) {
    const next = event.relatedTarget as Node | null;
    if (!next) return;
    if (buttonRef.current?.contains(next) || popoverRef.current?.contains(next)) {
      return;
    }
    const pop = popoverRef.current;
    if (!pop || typeof pop.hidePopover !== 'function') return;
    try {
      if (pop.matches(':popover-open')) pop.hidePopover();
    } catch {
      // Ignore if popover already closed
    }
  }

  const wrapClass = className
    ? `rr-local-grade-wrap inline-flex flex-wrap items-center gap-1.5 ${className}`
    : 'rr-local-grade-wrap inline-flex flex-wrap items-center gap-1.5';

  return (
    <span className={wrapClass} onBlur={handleBlur}>
      <button
        ref={buttonRef}
        type="button"
        popoverTarget={popoverId}
        aria-controls={popoverId}
        aria-label={explainAria}
        className="rr-local-grade-btn group inline-flex min-h-[44px] min-w-[44px] -my-2 cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent px-0.5 text-ink"
      >
        <span className="inline-flex min-h-[28px] items-center gap-1 rounded-[4px] border border-dashed border-field bg-surface px-2.5 py-0.5 text-[0.92rem] leading-tight font-medium text-ink tabular-nums group-hover:bg-mist">
          <span lang={localLang}>{trimmedLocal}</span>
          <span
            aria-hidden="true"
            className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border border-field text-[max(16px,0.78em)] leading-none font-semibold text-ink"
          >
            ?
          </span>
        </span>
      </button>

      <span
        ref={popoverRef}
        id={popoverId}
        popover="auto"
        role="region"
        aria-label={trimmedLocal}
        data-anchored="true"
        className="rr-term-popover rr-local-grade-popover"
      >
        <span lang={localLang} className="block font-semibold text-ink">{trimmedLocal}</span>
        <span className="mt-1.5 block text-ink">{explanation}</span>
        <span className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-2">
          <Link
            href="/glossary#graded"
            className="inline-flex min-h-[44px] min-w-[44px] items-center text-[0.92rem] font-medium text-ink underline hover:bg-mist"
          >
            {t('localGrades.readGlossary')}
          </Link>
          <button
            type="button"
            popoverTarget={popoverId}
            popoverTargetAction="hide"
            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-ink bg-transparent px-3 text-[0.92rem] font-medium text-ink hover:bg-mist"
          >
            {t('localGrades.close')}
          </button>
        </span>
      </span>

      {pendingGrade ? (
        <GradeTag grade={null} localGrade={null} pendingGrade={pendingGrade} />
      ) : null}
    </span>
  );
}
