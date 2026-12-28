import { ViewTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import {
  BASE_OVAL_RADIUS,
  buildOvalRingPath,
  COURSE_JUMP_MARKERS,
  resolveCourseSurfaces,
  surfaceFillVar,
  type CourseDirection,
  type CourseSurface,
  type StandCode,
} from './course-geometry';
import { CourseStandFootprints } from './course-stand-footprints';
import { StraightCourseSvg } from './straight-course-svg';

export interface CourseStandLink {
  code: StandCode;
  href: string;
  label?: string;
  detail?: string;
  priceText?: string;
  disabled?: boolean;
}

export interface CourseProps {
  surfaces: readonly CourseSurface[];
  surfaceOrder?: readonly CourseSurface[];
  direction: CourseDirection;
  size?: 'mini' | 'card' | 'full';
  stands?: readonly CourseStandLink[];
  showStandList?: boolean;
  activeStand?: StandCode | null;
  selectedStand?: StandCode | null;
  onStandHover?: (code: StandCode | null) => void;
  onStandSelect?: (code: StandCode) => void;
  standHrefFor?: (code: StandCode) => string;
  label?: string;
  decorative?: boolean;
  transitionSlug?: string;
  className?: string;
}

const SIZE_CLASSES: Record<'mini' | 'card' | 'full', string> = {
  mini: 'w-[100px] max-w-full',
  card: 'w-full max-w-[320px]',
  full: 'w-full',
};

function OvalCourseSvg({
  surfaces,
  direction,
  size,
  standCodes,
  standLabels,
  disabledStandCodes,
  activeStand,
  selectedStand,
  onStandHover,
  onStandSelect,
  standHrefFor,
  accessibleLabel,
  decorative,
}: {
  surfaces: readonly CourseSurface[];
  direction: 'left' | 'right';
  size: 'mini' | 'card' | 'full';
  standCodes?: readonly StandCode[];
  standLabels?: Partial<Record<StandCode, string>>;
  disabledStandCodes?: ReadonlySet<StandCode>;
  activeStand?: StandCode | null;
  selectedStand?: StandCode | null;
  onStandHover?: (code: StandCode | null) => void;
  onStandSelect?: (code: StandCode) => void;
  standHrefFor?: (code: StandCode) => string;
  accessibleLabel: string;
  decorative: boolean;
}) {
  const isRight = direction === 'right';
  const showDetails = size !== 'mini';
  const isDual = surfaces.length >= 2 && surfaces[0] !== 'jump';
  const hasJump = surfaces.includes('jump');
  const outerSurface = surfaces[0] ?? 'dirt';
  const innerSurface = surfaces[1];
  const hasStands = showDetails && standCodes && standCodes.length > 0;

  return (
    <svg
      viewBox={hasStands ? '92 24 1016 530' : '92 24 1016 496'}
      role={decorative ? undefined : hasStands ? 'group' : 'img'}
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
              <line key={`${marker.x}-${marker.y1}`} x1={marker.x} y1={marker.y1} x2={marker.x} y2={marker.y2} />
            ))}
          </g>
        ) : null}
        <path d="M545 455 H615 M598 441 L618 455 L598 469" fill="none" stroke="var(--color-ink)" strokeWidth={showDetails ? 3.5 : 8} strokeLinecap="round" strokeLinejoin="round" />
        <line x1="840" y1="413" x2="840" y2="497" stroke="var(--color-finish)" strokeWidth={showDetails ? 5 : 9} />
        <line x1="840" y1="413" x2="840" y2="386" stroke="var(--color-ink)" strokeWidth={showDetails ? 2.4 : 4} />
        <circle cx="840" cy="380" r={showDetails ? 8 : 11} fill="var(--color-finish)" />
      </g>
      {hasStands ? (
        <CourseStandFootprints
          codes={standCodes}
          labels={standLabels}
          disabledCodes={disabledStandCodes}
          activeStand={activeStand}
          selectedStand={selectedStand}
          onStandHover={onStandHover}
          onStandSelect={onStandSelect}
          standHrefFor={standHrefFor}
          baseY={510}
          mirrored={isRight}
        />
      ) : null}
    </svg>
  );
}

export function Course({
  surfaces,
  surfaceOrder,
  direction,
  size = 'full',
  stands,
  showStandList = true,
  activeStand,
  selectedStand,
  onStandHover,
  onStandSelect,
  standHrefFor,
  label,
  decorative = false,
  transitionSlug,
  className,
}: CourseProps) {
  const t = useTranslations('common.course');
  const resolvedSurfaces = resolveCourseSurfaces(surfaces, surfaceOrder);
  const surfaceText = resolvedSurfaces.map((s) => t(`surfaces.${s}`)).join(' / ');
  const directionText = t(`directions.${direction}`);
  const accessibleLabel = label ?? t('label', { surface: surfaceText, direction: directionText });
  const standCodes = stands?.map((s) => s.code);
  const disabledStandCodes = new Set(stands?.filter((s) => s.disabled).map((s) => s.code) ?? []);
  const standNames = direction === 'straight' ? 'straightStands' : 'stands';
  const standLabels: Partial<Record<StandCode, string>> = {};
  for (const stand of stands ?? []) {
    standLabels[stand.code] = stand.label ?? t(`${standNames}.${stand.code}`);
  }

  const diagram =
    direction === 'straight' ? (
      <StraightCourseSvg
        primarySurface={resolvedSurfaces[0] ?? 'dirt'}
        showDetails={size !== 'mini'}
        accessibleLabel={accessibleLabel}
        decorative={decorative}
        standCodes={standCodes}
        standLabels={standLabels}
        disabledStandCodes={disabledStandCodes}
        activeStand={activeStand}
        selectedStand={selectedStand}
        onStandHover={onStandHover}
        onStandSelect={onStandSelect}
        standHrefFor={standHrefFor}
      />
    ) : (
      <OvalCourseSvg
        surfaces={resolvedSurfaces}
        direction={direction}
        size={size}
        standCodes={standCodes}
        standLabels={standLabels}
        disabledStandCodes={disabledStandCodes}
        activeStand={activeStand}
        selectedStand={selectedStand}
        onStandHover={onStandHover}
        onStandSelect={onStandSelect}
        standHrefFor={standHrefFor}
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
        <p className="mt-2 text-base text-muted">{t('straightTrackNote')}</p>
      ) : null}
      {showStandList && stands && stands.length > 0 ? (
        <ul aria-label={t('standsRegion')} className="mt-5 grid list-none grid-cols-1 gap-4 p-0 min-[640px]:grid-cols-2 min-[960px]:grid-cols-4">
          {stands.map((stand) => (
            <li key={stand.code}>
              <Link href={stand.href} className="flex h-full min-h-[64px] flex-col justify-between border-t-[6px] border-ink pt-3.5 pb-2 text-ink no-underline hover:underline">
                <span className="text-[1.1rem] font-semibold">{stand.label ?? t(`${standNames}.${stand.code}`)}</span>
                {stand.detail ? <span className="mt-1 text-base text-muted">{stand.detail}</span> : null}
                {stand.priceText ? <span className="mt-2 font-semibold tabular-nums">{stand.priceText}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
