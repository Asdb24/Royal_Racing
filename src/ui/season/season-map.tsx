import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { SeasonMapVenue } from '@/lib/season-data';
import { buildSeasonHref, type SeasonQueryParams } from '@/lib/season-params';
import { japaneseNameFor } from '@/lib/japanese-name';
import { formatRegion } from '@/ui/courses/region-names';
import { ProperName } from '@/ui/proper-name';
import { CountrySvgMap, type RenderableMapMarker } from './country-svg-map';
import {
  JAPAN_ISLAND_RINGS,
  US_ALASKA_RINGS,
  US_CONTIGUOUS_RING,
  US_HAWAII_RINGS,
  US_PUERTO_RICO_RINGS,
} from './map-geometry-data';
import {
  buildSvgPathFromRings,
  computeMarkerHitRadii,
  detectActiveUsInsets,
  JAPAN_MAP_SIZE,
  markerRadiusForCount,
  projectJapanMercator,
  projectUsAlbers,
  resolveMarkerCollisions,
  US_CONTIGUOUS_MAP_HEIGHT,
  US_MAP_SIZE,
  type ProjectedPoint,
} from './map-projection';
import { SeasonResponsiveDetails } from './season-responsive-details';

export interface SeasonMapProps {
  venues: readonly SeasonMapVenue[];
  params: SeasonQueryParams;
}

const JP_LAND_PATH = buildSvgPathFromRings(JAPAN_ISLAND_RINGS, projectJapanMercator);

function buildUsLandPath(insets: { alaska: boolean; hawaii: boolean; puertoRico: boolean }) {
  const rings = [
    ...US_CONTIGUOUS_RING,
    ...(insets.alaska ? US_ALASKA_RINGS : []),
    ...(insets.hawaii ? US_HAWAII_RINGS : []),
    ...(insets.puertoRico ? US_PUERTO_RICO_RINGS : []),
  ];
  return buildSvgPathFromRings(rings, projectUsAlbers);
}

function buildMarkers(
  venues: readonly SeasonMapVenue[],
  project: (lat: number, lng: number) => ProjectedPoint | null,
  bounds: { width: number; height: number; padding: number },
  params: SeasonQueryParams,
  maxHitRadius: number,
): RenderableMapMarker[] {
  const inputs: Array<{ venue: SeasonMapVenue; x: number; y: number; radius: number }> = [];
  for (const venue of venues) {
    const pt = project(venue.lat, venue.lng);
    if (!pt) continue;
    inputs.push({ venue, x: pt.x, y: pt.y, radius: markerRadiusForCount(venue.raceCount) });
  }
  const resolved = resolveMarkerCollisions(
    inputs.map((item) => ({ slug: item.venue.slug, x: item.x, y: item.y, radius: item.radius })),
    bounds,
  );
  const hitRadii = computeMarkerHitRadii(resolved, maxHitRadius);
  const bySlug = new Map(inputs.map((item) => [item.venue.slug, item.venue]));
  return resolved.map((pos, index) => {
    const venue = bySlug.get(pos.slug)!;
    return {
      venue,
      x: pos.x,
      y: pos.y,
      anchorX: pos.anchorX,
      anchorY: pos.anchorY,
      radius: pos.radius,
      hitRadius: hitRadii[index] ?? pos.radius,
      href: buildSeasonHref(params, { country: venue.country, region: venue.region, page: 1 }),
    };
  });
}

export function SeasonMap({ venues, params }: SeasonMapProps) {
  const t = useTranslations('season.map');
  const locale = useLocale() as Locale;
  const usVenues = venues.filter((v) => v.country === 'US');
  const jpVenues = venues.filter((v) => v.country === 'JP');
  const showUs = params.country !== 'JP';
  const showJp = params.country !== 'US';
  const activeInsets = detectActiveUsInsets(usVenues);
  const hasAnyInset = activeInsets.alaska || activeInsets.hawaii || activeInsets.puertoRico;
  const usHeight = hasAnyInset ? US_MAP_SIZE.height : US_CONTIGUOUS_MAP_HEIGHT;

  const usMarkers = showUs
    ? buildMarkers(usVenues, projectUsAlbers, { width: US_MAP_SIZE.width, height: usHeight, padding: 14 }, params, 28)
    : [];
  const jpMarkers = showJp
    ? buildMarkers(jpVenues, projectJapanMercator, { ...JAPAN_MAP_SIZE, padding: 14 }, params, 22)
    : [];

  return (
    <section aria-labelledby="season-map-heading" className="rr-season-map-sticky mt-4 border-t border-rule bg-paper pt-4">
      <h2 id="season-map-heading" className="sr-only">
        {t('heading')}
      </h2>
      <SeasonResponsiveDetails summaryLabel={t('findByMap')}>
        <div className="mt-3 space-y-4 min-[1024px]:mt-0">
          <div className="space-y-4 bg-paper">
            <div className="space-y-2">
              <p className="text-[0.92rem] text-muted">{t('sizeNote')}</p>
              <p
                data-map-month-label=""
                hidden
                aria-hidden="true"
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-turf bg-mist px-2.5 py-0.5 text-[0.9rem] font-semibold text-ink"
              />
            </div>

            {showUs ? (
              <figure style={{ contain: 'layout style paint' }}>
                <CountrySvgMap
                  country="US"
                  width={US_MAP_SIZE.width}
                  height={usHeight}
                  landPath={buildUsLandPath(activeInsets)}
                  markers={usMarkers}
                  selectedRegion={params.region}
                  ariaLabel={t('usAria')}
                  locale={locale}
                  activeInsets={activeInsets}
                  raceCountLabel={(name, count) => t('venueAria', { name, count })}
                  insetLabels={{
                    alaska: t('alaska'),
                    hawaii: t('hawaii'),
                    puertoRico: t('puertoRico'),
                  }}
                />
                <figcaption className="mt-1.5 text-[0.9rem] text-muted">{t('usCaption')}</figcaption>
              </figure>
            ) : null}

            {showJp ? (
              <figure style={{ contain: 'layout style paint' }}>
                <CountrySvgMap
                  country="JP"
                  width={JAPAN_MAP_SIZE.width}
                  height={JAPAN_MAP_SIZE.height}
                  landPath={JP_LAND_PATH}
                  markers={jpMarkers}
                  selectedRegion={params.region}
                  ariaLabel={t('jpAria')}
                  locale={locale}
                  raceCountLabel={(name, count) => t('venueAria', { name, count })}
                />
                <figcaption className="mt-1.5 text-[0.9rem] text-muted">{t('jpCaption')}</figcaption>
              </figure>
            ) : null}
          <details className="rr-venue-list-details border-t border-rule pt-3">
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between rounded-[4px] px-1 text-base font-semibold text-ink hover:bg-mist">
              <span>{t('listHeading')}</span>
              <span aria-hidden="true" className="inline-flex items-center gap-1.5 text-[0.92rem] font-normal text-muted tabular-nums">
                <span>{venues.length}</span>
                <span className="rr-venue-toggle-glyph font-semibold text-ink">+</span>
              </span>
            </summary>
            {venues.length === 0 ? (
              <p className="mt-2 text-[0.92rem] text-muted">{t('empty')}</p>
            ) : (
              <ul className="mt-2 max-h-[300px] list-none divide-y divide-rule overflow-y-auto p-1">
                {venues.map((venue) => {
                  const href = buildSeasonHref(params, {
                    country: venue.country,
                    region: venue.region,
                    page: 1,
                  });
                  const isSelected =
                    params.region !== undefined &&
                    venue.region.toLowerCase() === params.region.toLowerCase();
                  const displayRegion = formatRegion(venue.region, locale);
                  const secondaryVenueJa = japaneseNameFor(venue.nameJa, venue.country, locale);
                  return (
                    <li key={venue.slug}>
                      <Link
                        href={href}
                        aria-current={isSelected ? 'true' : undefined}
                        className={`flex min-h-[44px] items-center justify-between gap-2 px-2 py-2 text-[0.92rem] no-underline hover:bg-mist ${
                          isSelected
                            ? 'border-l-4 border-ink bg-mist font-semibold text-finish'
                            : 'text-ink'
                        }`}
                      >
                        <span className="min-w-0 [&_[lang='ja']]:text-[0.9rem]">
                          <ProperName nameEn={venue.nameEn} nameJa={secondaryVenueJa} layout="stacked" />
                          <span
                            lang={locale !== 'en' && displayRegion === venue.region ? 'en' : undefined}
                            className="block text-[0.9rem] font-normal text-muted"
                          >
                            {displayRegion}
                          </span>
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums text-ink">
                          {isSelected ? '✓ ' : ''}
                          {t('countShort', { count: venue.raceCount })}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </details>
          </div>
        </div>
      </SeasonResponsiveDetails>
    </section>
  );
}
