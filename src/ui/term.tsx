import { isValidElement, useId, type CSSProperties, type ReactNode } from 'react';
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

const TERM_ANCHOR_STYLES = `
@supports (anchor-name: --a) and (position-area: block-end) {
  .rr-term-popover[data-anchored='true'] {
    position: fixed;
    inset: auto;
    margin: 0;
    margin-block: 6px;
    inline-size: min(34ch, calc(100vw - 16px));
    max-inline-size: calc(100vw - 16px);
    max-block-size: calc(100dvh - 16px);
    overflow-y: auto;
    position-area: block-end span-inline-end;
    position-try-fallbacks: flip-inline, flip-block, flip-block flip-inline, --rr-term-below-fit, --rr-term-above-fit;
  }

  @position-try --rr-term-below-fit {
    position-area: none;
    left: 8px;
    right: 8px;
    top: calc(anchor(bottom) + 6px);
    bottom: auto;
    inline-size: auto;
    max-inline-size: calc(100vw - 16px);
    max-block-size: calc(100dvh - 24px);
    overflow-y: auto;
  }

  @position-try --rr-term-above-fit {
    position-area: none;
    left: 8px;
    right: 8px;
    bottom: calc(anchor(top) + 6px);
    top: auto;
    inline-size: auto;
    max-inline-size: calc(100vw - 16px);
    max-block-size: calc(100dvh - 24px);
    overflow-y: auto;
  }
}
`;

export function extractVisibleLabel(node: ReactNode): string | null {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    let combined = '';
    for (const part of node) {
      const extracted = extractVisibleLabel(part);
      if (extracted === null) return null;
      combined += extracted;
    }
    return combined;
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    if (typeof node.type === 'string') {
      return extractVisibleLabel(node.props.children);
    }
    return null;
  }
  return null;
}

export function resolveTermButtonLabel(
  fallbackLabel: string,
  children: ReactNode,
  formatExplain: (term: string) => string,
): { ariaLabel: string | undefined; srOnlySuffix: string | null } {
  if (children === undefined || children === null) {
    return { ariaLabel: formatExplain(fallbackLabel), srOnlySuffix: null };
  }
  const extracted = extractVisibleLabel(children);
  if (extracted === null) {
    return { ariaLabel: undefined, srOnlySuffix: formatExplain(fallbackLabel) };
  }
  const cleaned = extracted.replace(/\s+/g, ' ').trim();
  const visible = cleaned.length > 0 ? cleaned : fallbackLabel;
  return { ariaLabel: formatExplain(visible), srOnlySuffix: null };
}

export interface TermProps {
  term: TermKey;
  children?: ReactNode;
  className?: string;
}

export function Term({ term, children, className }: TermProps) {
  const t = useTranslations('common.term');
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const popoverId = `rr-term-${rawId}`;
  const anchorName = `--rr-term-${rawId}`;
  const label = t(`terms.${term}.label`);
  const explanation = t(`terms.${term}.short`);
  const anchor = TERM_GLOSSARY_ANCHOR[term];
  const buttonName = resolveTermButtonLabel(label, children, (termText) =>
    t('explain', { term: termText }),
  );

  const buttonStyle = { anchorName } as CSSProperties;
  const popoverStyle = { positionAnchor: anchorName } as CSSProperties;

  return (
    <span className={className ? `inline ${className}` : 'inline'}>
      <style href="rr-term-anchor" precedence="default">
        {TERM_ANCHOR_STYLES}
      </style>
      <button
        type="button"
        popoverTarget={popoverId}
        aria-label={buttonName.ariaLabel}
        style={buttonStyle}
        className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent px-1 align-baseline font-medium text-ink underline decoration-dotted decoration-[1.5px] underline-offset-[0.25em] hover:bg-mist"
      >
        <span>{children ?? label}</span>
        {buttonName.srOnlySuffix ? (
          <span className="sr-only"> ({buttonName.srOnlySuffix})</span>
        ) : null}
        <span
          aria-hidden="true"
          className="ml-1 inline-flex h-[1.25em] min-h-[22px] w-[1.25em] min-w-[22px] shrink-0 items-center justify-center rounded-full border border-field text-[max(16px,0.9rem)] leading-none font-semibold text-ink no-underline"
        >
          ?
        </span>
      </button>

      <span
        id={popoverId}
        popover="auto"
        role="region"
        aria-label={label}
        data-anchored="true"
        style={popoverStyle}
        className="rr-term-popover"
      >
        <span className="block font-semibold text-ink">{label}</span>
        <span className="mt-1.5 block text-ink">{explanation}</span>
        <span className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-2">
          <Link
            href={`/glossary#${anchor}`}
            className="inline-flex min-h-[44px] min-w-[44px] items-center text-[max(16px,0.9rem)] font-medium text-ink underline hover:bg-mist"
          >
            {t('readGlossary')}
          </Link>
          <button
            type="button"
            popoverTarget={popoverId}
            popoverTargetAction="hide"
            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-ink bg-transparent px-3 text-[max(16px,0.9rem)] font-medium text-ink hover:bg-mist"
          >
            {t('close')}
          </button>
        </span>
      </span>
    </span>
  );
}
