import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { AdminRaceDaySummary } from '@/modules/admin';
import { buttonClasses } from '@/ui/button';
import { AdminProperName } from './admin-proper-name';
import { resolveProperName } from '@/ui/proper-name';

const GRID_COLS =
  'min-[1200px]:grid min-[1200px]:grid-cols-[minmax(0,0.9fr)_minmax(0,1.65fr)_minmax(0,0.95fr)_minmax(0,1.25fr)_minmax(0,1.05fr)] min-[1200px]:gap-4';

export function RaceDaysList({ items }: { items: readonly AdminRaceDaySummary[] }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.raceDays');
  const tStatus = useTranslations('admin.status');

  if (items.length === 0) {
    return (
      <p className="border-y border-rule py-8 text-base text-muted">
        {t('noResults')}
      </p>
    );
  }

  return (
    <div className="border-t border-rule">
      <div
        aria-hidden="true"
        className={`hidden border-b border-rule py-3 text-sm font-semibold text-muted ${GRID_COLS}`}
      >
        <span>{t('table.date')}</span>
        <span>{t('table.venue')}</span>
        <span>{t('table.status')}</span>
        <span>{t('table.inventory')}</span>
        <span>{t('table.action')}</span>
      </div>
      <ul className="list-none p-0">
        {items.map((day) => (
          <li
            key={day.id}
            className={`grid grid-cols-1 gap-3 border-b border-rule py-5 min-[1200px]:items-center ${GRID_COLS}`}
          >
            <div className="min-w-0 text-base font-medium text-ink tabular-nums">
              <span className="font-medium text-ink min-[1200px]:sr-only">
                {t('table.date')}:{' '}
              </span>
              {formatShortDate(day.onDate, locale)}
            </div>

            <div className="min-w-0">
              <p className="break-words text-base font-semibold text-ink">
                <span className="font-medium text-ink min-[1200px]:sr-only">
                  {t('table.venue')}:{' '}
                </span>
                <AdminProperName nameEn={day.venueNameEn} nameJa={day.venueNameJa} locale={locale} />
              </p>
              <p className="mt-0.5 break-words text-sm text-muted">
                {day.featuredRaceNameEn ? (
                  <>
                    <AdminProperName
                      nameEn={day.featuredRaceNameEn}
                      nameJa={day.featuredRaceNameJa}
                      locale={locale}
                    />
                    {' · '}
                  </>
                ) : null}
                {t('racesCount', { count: day.raceCount })}
                {' · '}
                {t('standsPriced', { count: day.pricedStandCount })}
              </p>
            </div>

            <div className="min-w-0">
              <span className="font-medium text-ink min-[1200px]:sr-only">
                {t('table.status')}:{' '}
              </span>
              <span className="inline-flex min-h-[32px] max-w-full items-center rounded-[4px] border border-rule bg-mist px-2.5 text-sm font-medium text-ink">
                {tStatus(day.status)}
              </span>
            </div>

            <p className="min-w-0 break-words text-sm text-ink tabular-nums">
              <span className="font-medium text-ink min-[1200px]:sr-only">
                {t('table.inventory')}:{' '}
              </span>
              <span>{t('soldLabel')}: {day.soldCount}</span>
              {' · '}
              <span>{t('heldLabel')}: {day.heldCount}</span>
              {' · '}
              <span>{t('freeLabel')}: {day.freeCount}</span>
            </p>

            <div className="min-w-0">
              <Link
                href={`/admin/race-days/${day.slug}`}
                className={`${buttonClasses('quiet')} w-full min-[1200px]:w-auto min-[1200px]:px-3`}
                aria-label={`${t('manageLink')}: ${resolveProperName({ nameEn: day.venueNameEn, nameJa: day.venueNameJa, locale }).primary} ${formatShortDate(day.onDate, locale)}`}
              >
                {t('manageLink')}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
