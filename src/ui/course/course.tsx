import { ViewTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import {
  BASE_OVAL_RADIUS,
  buildOvalRingPath,
  resolveCourseSurfaces,
  standFootprintSegments,
  surfaceFillVar,
  type CourseDirection,
  type CourseSurface,
  type StandCode,
} from './course-geometry';
import { StraightCourseSvg } from './course-straight';

export interface CourseStandLink {
  code: StandCode;
  href: string;
  label?: string;
  detail?: string;
  priceText?: string;
}

export interface CourseProps {
  surfaces: readonly CourseSurface[];
  direction: CourseDirection;
  size?: 'mini' | 'card' | 'full';
  stands?: readonly CourseStandLink[];
  activeStand?: StandCode;
  showStandList?: boolean;
  label?: string;
  decorative?: boolean;
  transitionSlug?: string;
  className?: string;
}

const SIZE_CLASSES: Record<'mini' | 'card' | 'full', string> = {
  mini: 'w-[120px] max-w-full',
  card: 'w-full max-w-[320px]',
  full: 'w-full',
};

function OvalCourseSvg({
  surfaces,
  direction,
  size,
  stands,
  activeStand,
  accessibleLabel,
  decorative,
}: {
  surfaces: readonly CourseSurface[];
  direction: 'left' | 'right';
  size: 'mini' | 'card' | 'full';
  stands?: readonly CourseStandLink[];
  activeStand?: StandCode;
  accessibleLabel: string;
  decorative: boolean;
}) {
  const isRight = direction === 'right';
  const showDetails = size !== 'mini';
  const isDual = surfaces.length >= 2 && surfaces[0] !== 'jump';
  const hasJump = surfaces.includes('jump');
  const outerSurface = surfaces[0] ?? 'dirt';
  const innerSurface = surfaces[1];
  const footprints = standFootprintSegments((stands ?? []).map((s) => s.code));

  return (
    <svg
      viewBox="92 24 1016 530"
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : accessibleLabel}
      aria-hidden={decorative ? true : undefined}
      className="block h-auto w-full"
    >
      <g transform={isRight ? 'translate(1200 0) scale(-1 1)' : undefined}>
        {isDual && innerSurface ? (
          <>
            <path d={buildOvalRingPath(BASE_OVAL_RADIUS + 20)} fill="none" stroke={surfaceFillVar(outerSurface)} strokeWidth="44" />
            <path d={buildOvalRingPath(BASE_OVAL_RADIUS - 24)} fill="none" stroke={surfaceFillVar(innerSurface)} strokeWidth="44" />
            <path d={buildOvalRingPath(BASE_OVAL_RADIUS - 2)} fill="none" stroke="var(--color-ink)" strokeWidth={showDetails ? 1.2 : 2.2} strokeDasharray="8 6" />
          </>
        ) : (
          <path d={buildOvalRingPath(BASE_OVAL_RADIUS)} fill="none" stroke={surfaceFillVar(outerSurface)} strokeWidth="84" />
        )}
        <path d={buildOvalRingPath(BASE_OVAL_RADIUS - 42)} fill="none" stroke="var(--color-ink)" strokeWidth={showDetails ? 2 : 5} />
        <path d={buildOvalRingPath(BASE_OVAL_RADIUS + 42)} fill="none" stroke="var(--color-ink)" strokeWidth={showDetails ? 2 : 5} />
        {showDetails ? (
          <>
            <path d={buildOvalRingPath(BASE_OVAL_RADIUS - 47)} fill="none" stroke="var(--color-ink)" strokeWidth="0.9" />
            <path d={buildOvalRingPath(BASE_OVAL_RADIUS + 47)} fill="none" stroke="var(--color-ink)" strokeWidth="0.9" />
          </>
        ) : null}
        {hasJump && showDetails ? (
          <g stroke="var(--color-ink)" strokeWidth="3.2" strokeLinecap="round">
            <line x1="500" y1="74" x2="500" y2="108" />
            <line x1="680" y1="74" x2="680" y2="108" />
            <line x1="590" y1="438" x2="590" y2="472" />
          </g>
        ) : null}
        {/* Direction chevron on the homestretch */}
        <path
          d="M545 455 H615 M598 441 L618 455 L598 469"
          fill="none"
          stroke="var(--color-ink)"
          strokeWidth={showDetails ? 3.5 : 8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Finish line and post */}
        <line x1="840" y1="413" x2="840" y2="497" stroke="var(--color-finish)" strokeWidth={showDetails ? 5 : 9} />
        <line x1="840" y1="413" x2="840" y2="386" stroke="var(--color-ink)" strokeWidth={showDetails ? 2.4 : 4} />
        <circle cx="840" cy="380" r={showDetails ? 8 : 11} fill="var(--color-finish)" />
        {showDetails && footprints.length > 0 ? (
          <g aria-hidden="true">
            {footprints.map((fp) => {
              const hasActive = Boolean(activeStand);
              const isSelected = activeStand === fp.code;
              return (
                <g
                  key={fp.code}
                  data-footprint={fp.code}
                  className="rr-stand-footprint"
                >
                  <rect
                    x={fp.x}
                    y={isSelected ? 504 : 510}
                    width={fp.width}
                    height={isSelected ? 24 : 18}
                    rx="3"
                    fill={isSelected ? 'var(--color-turf)' : 'var(--color-ink)'}
                    fillOpacity={hasActive && !isSelected ? 0.28 : 1}
                    stroke={isSelected ? 'var(--color-ink)' : 'none'}
                    strokeWidth={isSelected ? 2.4 : 0}
                  />
                  {isSelected ? (
                    <circle cx={fp.x + fp.width / 2} cy={496} r="4.5" fill="var(--color-turf)" />
                  ) : null}
                </g>
              );
            })}
          </g>
        ) : null}
      </g>
    </svg>
  );
}

export function Course({
  surfaces,
  direction,
  size = 'full',
  stands,
  activeStand,
  showStandList = true,
  label,
  decorative = false,
  transitionSlug,
  className,
}: CourseProps) {
  const t = useTranslations('common.course');
  const resolvedSurfaces = resolveCourseSurfaces(surfaces);
  const surfaceText = resolvedSurfaces.map((s) => t(`surfaces.${s}`)).join(' / ');
  const directionText = t(`directions.${direction}`);
  const accessibleLabel =
    label ?? t('label', { surface: surfaceText, direction: directionText });

  const diagram =
    direction === 'straight' ? (
      <StraightCourseSvg
        primarySurface={resolvedSurfaces[0] ?? 'dirt'}
        showDetails={size !== 'mini'}
        accessibleLabel={accessibleLabel}
        decorative={decorative}
      />
    ) : (
      <OvalCourseSvg
        surfaces={resolvedSurfaces}
        direction={direction}
        size={size}
        stands={stands}
        activeStand={activeStand}
        accessibleLabel={accessibleLabel}
        decorative={decorative}
      />
    );

  const wrappedDiagram = transitionSlug ? (
    <ViewTransition name={`course-${transitionSlug}`}>{diagram}</ViewTransition>
  ) : (
    diagram
  );

  return (
    <div className={className ? `${SIZE_CLASSES[size]} ${className}` : SIZE_CLASSES[size]}>
      {wrappedDiagram}
      {direction === 'straight' && size !== 'mini' ? (
        <p className="mt-2 text-sm text-muted">{t('straightTrackNote')}</p>
      ) : null}
      {showStandList && stands && stands.length > 0 ? (
        <ul
          aria-label={t('standsRegion')}
          className="mt-5 grid list-none grid-cols-1 gap-4 p-0 min-[640px]:grid-cols-2 min-[960px]:grid-cols-4"
        >
          {stands.map((stand) => (
            <li key={stand.code}>
              <Link
                href={stand.href}
                className="flex min-h-[64px] h-full flex-col justify-between border-t-[6px] border-ink pt-3.5 pb-2 text-ink no-underline hover:underline"
              >
                <span className="text-[1.1rem] font-semibold">
                  {stand.label ?? t(`stands.${stand.code}`)}
                </span>
                {stand.detail ? (
                  <span className="mt-1 text-sm text-muted">{stand.detail}</span>
                ) : null}
                {stand.priceText ? (
                  <span className="mt-2 font-semibold tabular-nums">{stand.priceText}</span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
