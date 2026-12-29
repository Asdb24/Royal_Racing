import { Link } from '@/i18n/navigation';
import type { SeasonMapVenue } from '@/lib/season-data';
import { US_INSET_BOXES, type ActiveUsInsets } from './map-projection';

export interface RenderableMapMarker {
  venue: SeasonMapVenue;
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  radius: number;
  hitRadius: number;
  href: string;
}

export function CountrySvgMap({
  country,
  width,
  height,
  landPath,
  markers,
  selectedRegion,
  ariaLabel,
  raceCountLabel,
  locale,
  activeInsets,
  insetLabels,
}: {
  country: 'US' | 'JP';
  width: number;
  height: number;
  landPath: string;
  markers: readonly RenderableMapMarker[];
  selectedRegion?: string;
  ariaLabel: string;
  raceCountLabel: (venueName: string, count: number) => string;
  locale: 'en' | 'ja' | 'vi';
  activeInsets?: ActiveUsInsets;
  insetLabels?: { alaska: string; hawaii: string; puertoRico: string };
}) {
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="group"
      aria-label={ariaLabel}
      className="block h-auto w-full overflow-visible rounded-[6px] border border-rule bg-surface"
    >
      {country === 'US' && insetLabels && activeInsets ? (
        <g aria-hidden="true">
          {activeInsets.alaska ? (
            <>
              <rect x={US_INSET_BOXES.alaska.x} y={US_INSET_BOXES.alaska.y} width={US_INSET_BOXES.alaska.width} height={US_INSET_BOXES.alaska.height} rx="4" fill="var(--color-paper)" stroke="var(--color-rule)" />
              <text x={US_INSET_BOXES.alaska.x + 8} y={US_INSET_BOXES.alaska.y + US_INSET_BOXES.alaska.height - 8} fontSize="16" fill="var(--color-muted)">{insetLabels.alaska}</text>
            </>
          ) : null}
          {activeInsets.hawaii ? (
            <>
              <rect x={US_INSET_BOXES.hawaii.x} y={US_INSET_BOXES.hawaii.y} width={US_INSET_BOXES.hawaii.width} height={US_INSET_BOXES.hawaii.height} rx="4" fill="var(--color-paper)" stroke="var(--color-rule)" />
              <text x={US_INSET_BOXES.hawaii.x + 8} y={US_INSET_BOXES.hawaii.y + US_INSET_BOXES.hawaii.height - 8} fontSize="16" fill="var(--color-muted)">{insetLabels.hawaii}</text>
            </>
          ) : null}
          {activeInsets.puertoRico ? (
            <>
              <rect x={US_INSET_BOXES.puertoRico.x} y={US_INSET_BOXES.puertoRico.y} width={US_INSET_BOXES.puertoRico.width} height={US_INSET_BOXES.puertoRico.height} rx="4" fill="var(--color-paper)" stroke="var(--color-rule)" />
              <text x={US_INSET_BOXES.puertoRico.x + 8} y={US_INSET_BOXES.puertoRico.y + US_INSET_BOXES.puertoRico.height - 8} fontSize="16" fill="var(--color-muted)">{insetLabels.puertoRico}</text>
            </>
          ) : null}
        </g>
      ) : null}

      <path
        d={landPath}
        fill="var(--color-mist)"
        stroke="var(--color-field)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />

      {markers.map((marker) => {
        const shifted = Math.hypot(marker.x - marker.anchorX, marker.y - marker.anchorY) > 6;
        const isSelected =
          selectedRegion !== undefined &&
          marker.venue.region.toLowerCase() === selectedRegion.toLowerCase();
        const venueLabel =
          locale === 'ja' && marker.venue.nameJa ? marker.venue.nameJa : marker.venue.nameEn;
        const label = raceCountLabel(venueLabel, marker.venue.raceCount);
        return (
          <g key={marker.venue.slug} data-map-venue={marker.venue.slug}>
            {shifted ? (
              <line
                x1={marker.anchorX}
                y1={marker.anchorY}
                x2={marker.x}
                y2={marker.y}
                stroke="var(--color-field)"
                strokeWidth="1"
              />
            ) : null}
            <Link
              href={marker.href}
              aria-label={label}
              aria-current={isSelected ? 'true' : undefined}
            >
              <title>{label}</title>
              <circle
                cx={marker.x}
                cy={marker.y}
                r={marker.hitRadius}
                fill="transparent"
                className="rr-map-hit"
              />
              {isSelected ? (
                <circle
                  cx={marker.x}
                  cy={marker.y}
                  r={marker.radius + 3.5}
                  fill="none"
                  stroke="var(--color-ink)"
                  strokeWidth="2"
                />
              ) : null}
              <circle
                cx={marker.x}
                cy={marker.y}
                r={marker.radius}
                data-selected={isSelected ? 'true' : 'false'}
                className="rr-map-dot"
                fill={isSelected ? 'var(--color-finish)' : 'var(--color-ink)'}
                fillOpacity={isSelected ? 0.95 : 0.85}
                stroke="var(--color-surface)"
                strokeWidth="1.6"
              />
            </Link>
          </g>
        );
      })}
    </svg>
  );
}
