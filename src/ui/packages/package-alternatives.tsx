import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import { standNameKey, type TrackDirection } from '@/lib/stand-names';
import type { PackageDetail } from '@/modules/packages';
import { buttonClasses } from '@/ui/button';

/** What to do when people are waiting for a stand: another stand of the bundle, or single days. */
export function PackageAlternatives({
  detail,
  blockedStandIds,
  direction,
  locale,
}: {
  detail: PackageDetail;
  blockedStandIds: readonly number[];
  direction: TrackDirection;
  locale: Locale;
}) {
  const t = useTranslations('packages');
  const tCourse = useTranslations('common.course');
  return (
    <div className="flex flex-wrap gap-2">
      {detail.stands
        .filter((stand) => !blockedStandIds.includes(stand.standId))
        .map((stand) => (
          <Link
            key={stand.standId}
            href={`/packages/${detail.slug}?stand=${stand.code}#bundle-seats-heading`}
            className={buttonClasses('quiet')}
          >
            {t('tryOtherStand', { stand: tCourse(standNameKey(stand.code, direction)) })}
          </Link>
        ))}
      {detail.days.map((day) => (
        <Link key={day.raceDayId} href={`/race-days/${day.slug}`} className={buttonClasses('quiet')}>
          {t('bookSingleDays')} ({formatShortDate(day.onDate, locale)})
        </Link>
      ))}
    </div>
  );
}
