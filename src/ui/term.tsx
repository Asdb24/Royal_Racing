import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';

export type TermKey =
  | 'g1'
  | 'g2'
  | 'g3'
  | 'listed'
  | 'furlong'
  | 'turf'
  | 'dirt'
  | 'jump'
  | 'handicap'
  | 'direction'
  | 'seating'
  | 'draw'
  | 'photoFinish';

export const TERM_GLOSSARY_ANCHOR: Record<TermKey, string> = {
  g1: 'graded',
  g2: 'graded',
  g3: 'graded',
  listed: 'listed',
  furlong: 'furlong',
  turf: 'surfaces',
  dirt: 'surfaces',
  jump: 'jump',
  handicap: 'handicap',
  direction: 'direction',
  seating: 'seating',
  draw: 'draw',
  photoFinish: 'photoFinish',
};

export interface TermProps {
  term: TermKey;
  children?: React.ReactNode;
  className?: string;
}

export function Term({ term, children, className }: TermProps) {
  const t = useTranslations('common.term');
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const popoverId = `rr-term-${rawId}`;
  const label = t(`terms.${term}.label`);
  const explanation = t(`terms.${term}.short`);
  const anchor = TERM_GLOSSARY_ANCHOR[term];

  return (
    <span className={className ? `inline ${className}` : 'inline'}>
      <button
        type="button"
        popoverTarget={popoverId}
        aria-label={t('explain', { term: label })}
        className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent px-1 align-baseline font-medium text-ink underline decoration-dotted decoration-[1.5px] underline-offset-[0.25em] hover:bg-mist"
      >
        <span>{children ?? label}</span>
        <span
          aria-hidden="true"
          className="ml-1 inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border border-field text-[0.75rem] leading-none font-semibold text-ink no-underline"
        >
          ?
        </span>
      </button>

      <span
        id={popoverId}
        popover="auto"
        role="region"
        aria-label={label}
        className="rr-term-popover"
      >
        <span className="block font-semibold text-ink">{label}</span>
        <span className="mt-1.5 block text-ink">{explanation}</span>
        <span className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-2">
          <Link
            href={`/glossary#${anchor}`}
            className="inline-flex min-h-[44px] min-w-[44px] items-center text-sm font-medium text-ink underline hover:bg-mist"
          >
            {t('readGlossary')}
          </Link>
          <button
            type="button"
            popoverTarget={popoverId}
            popoverTargetAction="hide"
            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-ink bg-transparent px-3 text-sm font-medium text-ink hover:bg-mist"
          >
            {t('close')}
          </button>
        </span>
      </span>
    </span>
  );
}
