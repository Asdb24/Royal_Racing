import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { SeasonMapVenue } from '@/lib/season-data';
import { buildSeasonHref, type SeasonQueryParams } from '@/lib/season-params';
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
  JAPAN_MAP_SIZE,
  markerRadiusForCount,
  projectJapanMercator,
  projectUsAlbers,
  resolveMarkerCollisions,
  US_MAP_SIZE,
  type ProjectedPoint,
} from './map-projection';

export interface SeasonMapProps {
  venues: readonly SeasonMapVenue[];
  params: SeasonQueryParams;
}

const US_LAND_PATH = buildSvgPathFromRings(
  [...US_CONTIGUOUS_RING, ...US_ALASKA_RINGS, ...US_HAWAII_RINGS, ...US_PUERTO_RICO_RINGS],
  projectUsAlbers,
);
const JP_LAND_PATH = buildSvgPathFromRings(JAPAN_ISLAND_RINGS, projectJapanMercator);

function buildMarkers(
  venues: readonly SeasonMapVenue[],
  project: (lat: number, lng: number) => ProjectedPoint | null,
  bounds: { width: number; height: number; padding: number },
  params: SeasonQueryParams,
): RenderableMapMarker[] {
  const inputs: Array<{ venue: SeasonMapVenue; x: number; y: number; radius: number }> = [];
  for (const venue of venues) {
    const pt = project(venue.lat, venue.lng);
    if (!pt) continue;
    inputs.push({
      venue,
      x: pt.x,
      y: pt.y,
      radius: markerRadiusForCount(venue.raceCount),
    });
  }

  const resolved = resolveMarkerCollisions(
    inputs.map((item) => ({ slug: item.venue.slug, x: item.x, y: item.y, radius: item.radius })),
    bounds,
  );
  const bySlug = new Map(inputs.map((item) => [item.venue.slug, item.venue]));

  return resolved.map((pos) => {
    const venue = bySlug.get(pos.slug)!;
    return {
      venue,
      x: pos.x,
      y: pos.y,
      anchorX: pos.anchorX,
      anchorY: pos.anchorY,
      radius: pos.radius,
      href: buildSeasonHref(params, {
        country: venue.country,
        region: venue.region,
        page: 1,
      }),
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

  const usMarkers = showUs
    ? buildMarkers(usVenues, projectUsAlbers, { ...US_MAP_SIZE, padding: 14 }, params)
    : [];
  const jpMarkers = showJp
    ? buildMarkers(jpVenues, projectJapanMercator, { ...JAPAN_MAP_SIZE, padding: 14 }, params)
    : [];

  return (
    <section aria-labelledby="season-map-heading" className="mt-10 border-t border-rule pt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="season-map-heading" className="text-[1.45rem] font-semibold text-ink">
          {t('heading')}
        </h2>
        <p className="text-sm text-muted">{t('sizeNote')}</p>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 min-[1024px]:grid-cols-[minmax(0,1fr)_320px]">
        <div
          className={
            showUs && showJp
              ? 'grid grid-cols-1 gap-4 min-[640px]:grid-cols-[1.39fr_1fr]'
              : 'max-w-[680px]'
          }
        >
          {showUs ? (
            <figure>
              <CountrySvgMap
                country="US"
                width={US_MAP_SIZE.width}
                height={US_MAP_SIZE.height}
                landPath={US_LAND_PATH}
                markers={usMarkers}
                selectedRegion={params.region}
                ariaLabel={t('usAria')}
                locale={locale}
                raceCountLabel={(name, count) => t('venueAria', { name, count })}
                insetLabels={{
                  alaska: t('alaska'),
                  hawaii: t('hawaii'),
                  puertoRico: t('puertoRico'),
                }}
              />
              <figcaption className="mt-2 text-sm text-muted">{t('usCaption')}</figcaption>
            </figure>
          ) : null}

          {showJp ? (
            <figure>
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
              <figcaption className="mt-2 text-sm text-muted">{t('jpCaption')}</figcaption>
            </figure>
          ) : null}
        </div>

        <div className="border-t border-rule pt-3 min-[1024px]:border-t-0 min-[1024px]:border-l min-[1024px]:pt-0 min-[1024px]:pl-5">
          <h3 className="text-base font-semibold text-ink">{t('listHeading')}</h3>
          {venues.length === 0 ? (
            <p className="mt-3 text-sm text-muted">{t('empty')}</p>
          ) : (
            <ul className="mt-2 max-h-[340px] list-none divide-y divide-rule overflow-y-auto p-2">
              {venues.map((venue) => {
                const href = buildSeasonHref(params, {
                  country: venue.country,
                  region: venue.region,
                  page: 1,
                });
                const isSelected =
                  params.region !== undefined &&
                  venue.region.toLowerCase() === params.region.toLowerCase();
                return (
                  <li key={venue.slug}>
                    <Link
                      href={href}
                      aria-current={isSelected ? 'true' : undefined}
                      className={`flex min-h-[44px] items-center justify-between gap-3 px-2 py-2 text-sm no-underline hover:bg-mist ${
                        isSelected ? 'border-l-4 border-ink bg-mist font-semibold text-finish' : 'text-ink'
                      }`}
                    >
                      <span className="min-w-0">
                        <ProperName nameEn={venue.nameEn} nameJa={venue.nameJa} layout="stacked" />
                        <span lang={locale !== 'en' ? 'en' : undefined} className="block text-xs font-normal text-muted">{venue.region}</span>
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
        </div>
      </div>
    </section>
  );
}
