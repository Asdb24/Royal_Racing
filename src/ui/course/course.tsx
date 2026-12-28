import { ViewTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import {
  BASE_OVAL_RADIUS,
  buildOvalRingPath,
  COURSE_JUMP_MARKERS,
  resolveCourseSurfaces,
  standFootprintSegments,
  surfaceFillVar,
  type CourseDirection,
  type CourseSurface,
  type StandCode,
} from './course-geometry';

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

function StraightCourseSvg({
  primarySurface,
  showDetails,
  accessibleLabel,
  decorative,
}: {
  primarySurface: CourseSurface;
  showDetails: boolean;
  accessibleLabel: string;
  decorative: boolean;
}) {
  return (
    <svg
      viewBox="92 140 1016 260"
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : accessibleLabel}
      aria-hidden={decorative ? true : undefined}
      className="block h-auto w-full"
    >
      <rect x="160" y="218" width="880" height="84" fill={surfaceFillVar(primarySurface)} />
      <line x1="160" y1="218" x2="1040" y2="218" stroke="var(--color-ink)" strokeWidth="2.4" />
      <line x1="160" y1="302" x2="1040" y2="302" stroke="var(--color-ink)" strokeWidth="2.4" />
      {/* Start gate */}
      <line x1="196" y1="208" x2="196" y2="312" stroke="var(--color-ink)" strokeWidth="3.2" />
      {/* Two Ban'ei hills */}
      <path d="M430 218 V302 M446 218 V302" stroke="var(--color-ink)" strokeWidth="1.4" strokeDasharray="5 5" />
      <path d="M680 218 V302 M706 218 V302" stroke="var(--color-ink)" strokeWidth="1.4" strokeDasharray="5 5" />
      {/* Direction arrow */}
      <path
        d="M270 260 H370 M354 246 L372 260 L354 274"
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth={showDetails ? 3.2 : 4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Finish line and post */}
      <line x1="990" y1="212" x2="990" y2="308" stroke="var(--color-finish)" strokeWidth="5" />
      <line x1="990" y1="212" x2="990" y2="180" stroke="var(--color-ink)" strokeWidth="2.4" />
      <circle cx="990" cy="174" r="9" fill="var(--color-finish)" />
    </svg>
  );
}

function OvalCourseSvg({
  surfaces,
  direction,
  size,
  stands,
  accessibleLabel,
  decorative,
}: {
  surfaces: readonly CourseSurface[];
  direction: 'left' | 'right';
  size: 'mini' | 'card' | 'full';
  stands?: readonly CourseStandLink[];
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
            {COURSE_JUMP_MARKERS.map((marker) => (
              <line
                key={`${marker.x}-${marker.y1}`}
                x1={marker.x}
                y1={marker.y1}
                x2={marker.x}
                y2={marker.y2}
              />
            ))}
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
            {footprints.map((fp) => (
              <rect
                key={fp.code}
                x={fp.x}
                y={510}
                width={fp.width}
                height={18}
                rx="3"
                fill="var(--color-ink)"
              />
            ))}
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
      {stands && stands.length > 0 ? (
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
