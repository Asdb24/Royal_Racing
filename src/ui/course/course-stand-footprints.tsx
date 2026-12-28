import { standFootprintSegments, type StandCode } from './course-geometry';

export interface CourseStandFootprintsProps {
  codes: readonly StandCode[];
  labels?: Partial<Record<StandCode, string>>;
  disabledCodes?: ReadonlySet<StandCode>;
  activeStand?: StandCode | null;
  selectedStand?: StandCode | null;
  onStandHover?: (code: StandCode | null) => void;
  onStandSelect?: (code: StandCode) => void;
  standHrefFor?: (code: StandCode) => string;
  baseY?: number;
  mirrored?: boolean;
}

export function CourseStandFootprints({
  codes,
  labels,
  disabledCodes,
  activeStand = null,
  selectedStand = null,
  onStandHover,
  onStandSelect,
  standHrefFor,
  baseY = 508,
  mirrored = false,
}: CourseStandFootprintsProps) {
  const footprints = standFootprintSegments(codes);
  if (footprints.length === 0) return null;

  return (
    <g>
      {footprints.map((fp) => {
        const isSelected = selectedStand === fp.code;
        const isActive = activeStand === fp.code;
        const y = isSelected ? baseY - 2 : baseY;
        const height = isSelected ? 24 : 20;
        const cx = fp.x + fp.width / 2;
        const fill = isSelected
          ? 'var(--color-ink)'
          : isActive
            ? 'var(--color-turf)'
            : 'var(--color-surface)';
        const stroke = isSelected || isActive ? 'var(--color-ink)' : 'var(--color-field)';
        const strokeWidth = isSelected || isActive ? 3 : 2;
        const label = labels?.[fp.code] ?? fp.code;
        const href = standHrefFor?.(fp.code);

        const shape = (
          <g
            className="rr-stand-footprint"
            data-footprint={fp.code}
            data-stand-code={fp.code}
            data-selected={isSelected ? 'true' : 'false'}
            data-active={isActive ? 'true' : 'false'}
          >
            {isSelected || isActive ? (
              <polygon
                points={`${cx - 8},${y - 3} ${cx + 8},${y - 3} ${cx},${y - 14}`}
                fill="var(--color-ink)"
              />
            ) : null}
            <rect
              x={fp.x}
              y={y}
              width={fp.width}
              height={height}
              rx="4"
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
            />
            {isSelected ? (
              <path
                d={`M${cx - 8} ${y + height / 2} l5 5 l11 -10`}
                transform={mirrored ? `translate(${cx * 2} 0) scale(-1 1)` : undefined}
                fill="none"
                stroke="var(--color-paper)"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {isActive ? (
              <rect
                x={fp.x - 4}
                y={y - 4}
                width={fp.width + 8}
                height={height + 8}
                rx="6"
                fill="none"
                stroke="var(--color-ink)"
                strokeWidth="2.5"
                strokeDasharray="6 4"
              />
            ) : null}
          </g>
        );

        const transform = mirrored ? 'translate(1200 0) scale(-1 1)' : undefined;
        const isDisabled = disabledCodes?.has(fp.code) ?? false;
        if (isDisabled || (!href && !onStandSelect && !onStandHover)) {
          return (
            <g key={fp.code} aria-hidden="true" opacity={isDisabled ? '0.4' : undefined} transform={transform}>
              {shape}
            </g>
          );
        }

        return (
          <g key={fp.code} transform={transform}>
            <a
              href={href ?? `#stand-${fp.code}`}
              aria-label={label}
              aria-current={isSelected ? 'true' : undefined}
              className="cursor-pointer focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ink"
              onMouseEnter={() => onStandHover?.(fp.code)}
              onMouseLeave={() => onStandHover?.(null)}
              onFocus={() => onStandHover?.(fp.code)}
              onBlur={() => onStandHover?.(null)}
              onClick={(event) => {
                if (onStandSelect) {
                  event.preventDefault();
                  onStandSelect(fp.code);
                }
              }}
            >
              <title>{label}</title>
              {shape}
            </a>
          </g>
        );
      })}
    </g>
  );
}
