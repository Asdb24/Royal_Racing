import { sourcedSurfaceOrder } from '@/ui/course';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate, formatStart } from '@/lib/dates';
import { formatDistance } from '@/lib/distance';
import { formatMoney } from '@/lib/money';
import { formatViewerTimeWithZone } from '@/lib/timezone-display';
import { japaneseNameFor } from '@/lib/japanese-name';
import type { VenueDetail, VenueEventItem } from '@/modules/catalog';
import type { FeaturedRaceDay } from '@/modules/race-days';
import { resolveProperName } from '@/ui/proper-name';
import { resolveRaceDaySaleState } from '@/ui/race-day/sale-state';
import type {
  HomeHistoryEventView,
  HomeHistorySpotlightView,
  StageDayView,
  StageStandView,
  StandCode,
} from './home-types';

export interface HomeStandLabels {
  names: Record<StandCode, string>;
  details: Record<StandCode, string>;
  fromPrice: (price: string) => string;
}

export function parseHomeCountryFilter(
  raw: string | string[] | undefined,
): 'US' | 'JP' | undefined {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.toUpperCase();
  if (value === 'US' || value === 'JP') return value;
  return undefined;
}

function buildStands(
  day: FeaturedRaceDay,
  locale: Locale,
  labels: HomeStandLabels,
  showReferencePrices: boolean,
): StageStandView[] {
  return day.stands.map((stand) => ({
    code: stand.code,
    href: `/race-days/${day.raceDaySlug}#stand-${stand.code}`,
    label: labels.names[stand.code],
    detail: labels.details[stand.code],
    priceText: showReferencePrices ? formatMoney(stand.priceMinor, stand.currency, locale) : null,
  }));
}

export function buildStageDays(
  days: readonly FeaturedRaceDay[],
  locale: Locale,
  labels: HomeStandLabels,
  canSellBySlug: Readonly<Record<string, boolean>> = {},
  now: Date = new Date(),
): StageDayView[] {
  return days.map((day) => {
    const start = formatStart(day.firstRaceAt, day.venue.timezone, locale);
    const minStand = day.stands.reduce<(typeof day.stands)[number] | null>(
      (best, cur) => (best === null || cur.priceMinor < best.priceMinor ? cur : best),
      null,
    );
    const saleState = resolveRaceDaySaleState({
      status: day.status,
      venueStatus: day.venue.status,
      standCount: day.stands.length,
      onDate: day.onDate,
      timezone: day.venue.timezone,
    }, { now });
    const direction = day.venue.direction === 'right' ? 'right' : 'left';
    const surface = day.surface === 'turf' ? 'turf' : 'dirt';
    const raceProper = resolveProperName({ nameEn: day.raceNameEn, nameJa: day.raceNameJa, locale });
    const venueProper = resolveProperName({ nameEn: day.venue.nameEn, nameJa: day.venue.nameJa, locale });

    return {
      raceSlug: day.raceSlug,
      raceDaySlug: day.raceDaySlug,
      raceNameEn: day.raceNameEn,
      raceNameJa: japaneseNameFor(day.raceNameJa, day.venue.country, locale),
      displayRaceName: raceProper.primary,
      racePrimaryLang: raceProper.primaryLang,
      venueSlug: day.venue.slug,
      venueNameEn: day.venue.nameEn,
      venueNameJa: japaneseNameFor(day.venue.nameJa, day.venue.country, locale),
      displayVenueName: venueProper.primary,
      venuePrimaryLang: venueProper.primaryLang,
      country: day.venue.country,
      direction,
      surface,
      grade: day.grade,
      localGrade: day.localGrade ?? null,
      dateText: formatRaceDate(day.onDate, locale),
      timeLocal: start.local,
      timeViewer: start.viewer ? formatViewerTimeWithZone(day.firstRaceAt, locale, start.viewer) : null,
      distanceText: formatDistance(day.distanceM, locale, { country: day.venue.country }),
      isTentative: day.raceDayDateStatus === 'tentative',
      isRaceTentative: day.dateStatus === 'tentative',
      timeEstimated: day.timeEstimated,
      fromPriceText:
        saleState.showReferencePrices && minStand
          ? labels.fromPrice(formatMoney(minStand.priceMinor, minStand.currency, locale))
          : null,
      canSell: canSellBySlug[day.raceDaySlug] ?? false,
      stands: buildStands(day, locale, labels, saleState.showReferencePrices),
    };
  });
}

function localizedEventCopy(event: VenueEventItem, locale: Locale): { title: string; summary: string } {
  if (locale === 'ja') return { title: event.titleJa, summary: event.summaryJa || event.bodyJa };
  if (locale === 'vi') return { title: event.titleVi, summary: event.summaryVi || event.bodyVi };
  return { title: event.titleEn, summary: event.summaryEn || event.bodyEn };
}

export function buildHistorySpotlight(
  venue: VenueDetail | null,
  locale: Locale,
  maxEvents = 5,
): HomeHistorySpotlightView | null {
  if (!venue || venue.events.length === 0) return null;

  const sorted = [...venue.events].sort((a, b) => a.year - b.year || a.id - b.id);
  const founding = sorted.find((e) => e.kind === 'founding') ?? sorted[0]!;
  const featured = sorted.filter((e) => e.featured && e.id !== founding.id);
  const others = sorted.filter((e) => e.id !== founding.id && !e.featured);

  const pickedIds = new Set<number>([founding.id]);
  const picked: VenueEventItem[] = [founding];
  for (const candidate of [...featured, ...others.slice(-2), ...others]) {
    if (picked.length >= maxEvents) break;
    if (pickedIds.has(candidate.id)) continue;
    pickedIds.add(candidate.id);
    picked.push(candidate);
  }
  picked.sort((a, b) => a.year - b.year || a.id - b.id);

  const events: HomeHistoryEventView[] = picked.map((ev) => {
    const copy = localizedEventCopy(ev, locale);
    return {
      id: ev.id,
      year: ev.year,
      title: copy.title,
      summary: copy.summary,
      sourceUrl: ev.sourceUrl,
    };
  });

  const proper = resolveProperName({ nameEn: venue.nameEn, nameJa: venue.nameJa, locale });
  return {
    venueSlug: venue.slug,
    venueNameEn: venue.nameEn,
    venueNameJa: venue.nameJa,
    displayVenueName: proper.primary,
    venuePrimaryLang: proper.primaryLang,
    sinceYear: founding.year,
    surfaces: venue.surface,
    surfaceOrder: sourcedSurfaceOrder(venue.slug),
    direction: venue.direction,
    events,
  };
}
