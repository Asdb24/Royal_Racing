import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { SharedElement } from './shared-element';

export type SilkPattern = 'chevron' | 'hoop' | 'diamond' | 'spot';

export type SilkSize = 'sm' | 'md' | 'lg' | number;

export interface SilkProps {
  pattern: SilkPattern;
  colorA: string;
  colorB: string;
  size?: SilkSize;
  horseName?: string;
  title?: string;
  decorative?: boolean;
  caption?: string;
  transitionSlug?: string;
  className?: string;
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function sanitizeHexColor(input: string, fallback: string): string {
  const trimmed = input.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

export function buildSilkLabel({
  pattern,
  horseName,
  title,
  t,
}: {
  pattern: SilkPattern;
  horseName?: string;
  title?: string;
  t: (key: 'altWithHorse' | 'altWithPattern' | `patterns.${SilkPattern}`, values?: Record<string, string>) => string;
}): string {
  if (title) return title;
  if (horseName) return t('altWithHorse', { name: horseName });
  return t('altWithPattern', { pattern: t(`patterns.${pattern}`) });
}

function resolvePixelSize(size: SilkSize): number {
  if (typeof size === 'number') return size;
  if (size === 'sm') return 32;
  if (size === 'lg') return 96;
  return 48;
}

const SILK_BODY_PATH =
  'M22 10 L32 6 L42 10 L58 20 L53 31 L45 27 L45 58 L19 58 L19 27 L11 31 L6 20 Z';

function PatternOverlay({ pattern, colorB }: { pattern: SilkPattern; colorB: string }) {
  const seam = {
    stroke: 'var(--color-ink)',
    strokeOpacity: 0.28,
    strokeWidth: 0.9,
  } as const;

  if (pattern === 'chevron') {
    return (
      <path
        d="M16 32 L32 45 L48 32 L48 41 L32 54 L16 41 Z"
        fill={colorB}
        {...seam}
      />
    );
  }
  if (pattern === 'hoop') {
    return (
      <>
        <rect x="16" y="25" width="32" height="8" fill={colorB} {...seam} />
        <rect x="16" y="41" width="32" height="8" fill={colorB} {...seam} />
      </>
    );
  }
  if (pattern === 'diamond') {
    return (
      <polygon
        points="32,20 44,36 32,52 20,36"
        fill={colorB}
        {...seam}
      />
    );
  }
  return (
    <>
      <circle cx="26" cy="27" r="4.2" fill={colorB} {...seam} />
      <circle cx="38" cy="27" r="4.2" fill={colorB} {...seam} />
      <circle cx="32" cy="39" r="4.5" fill={colorB} {...seam} />
      <circle cx="26" cy="50" r="3.6" fill={colorB} {...seam} />
      <circle cx="38" cy="50" r="3.6" fill={colorB} {...seam} />
    </>
  );
}

export function Silk({
  pattern,
  colorA,
  colorB,
  size = 'md',
  horseName,
  title,
  decorative = false,
  caption,
  transitionSlug,
  className,
}: SilkProps) {
  const t = useTranslations('common.silk');
  const clipId = `rr-silk-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const px = resolvePixelSize(size);
  const bodyColor = sanitizeHexColor(colorA, '#14553A');
  const accentColor = sanitizeHexColor(colorB, '#FFFFFF');
  const label = buildSilkLabel({
    pattern,
    horseName,
    title,
    t: (key, values) => (values ? t(key, values) : t(key)),
  });

  const svg = (
    <svg
      width={px}
      height={px}
      viewBox="0 0 64 64"
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={SILK_BODY_PATH} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <path d={SILK_BODY_PATH} fill={bodyColor} />
        <PatternOverlay pattern={pattern} colorB={accentColor} />
        <path d="M26 6 Q32 14 38 6" fill="none" stroke="var(--color-ink)" strokeWidth="1.2" strokeOpacity="0.45" />
      </g>
      {/* Crisp ink outline keeps pale/white silks clearly visible on light paper */}
      <path
        d={SILK_BODY_PATH}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M19 27 V22 M45 27 V22"
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="1.1"
        strokeOpacity="0.45"
        strokeLinecap="round"
      />
    </svg>
  );

  const wrappedSvg = transitionSlug ? (
    <SharedElement name={`silk-${transitionSlug}`}>{svg}</SharedElement>
  ) : (
    svg
  );

  if (!caption) {
    return wrappedSvg;
  }

  return (
    <figure className="inline-flex flex-col items-center gap-2">
      {wrappedSvg}
      <figcaption className="text-[0.92rem] text-muted">{caption}</figcaption>
    </figure>
  );
}
