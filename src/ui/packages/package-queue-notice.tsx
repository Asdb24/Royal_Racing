import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { standNameKey, type TrackDirection } from '@/lib/stand-names';
import type { PackageDetail } from '@/modules/packages';
import { PackageAlternatives } from './package-alternatives';

/** Takes the place of the seat list while people are waiting for this stand on one of the days. */
export function PackageQueueNotice({
  detail,
  standId,
  direction,
  locale,
}: {
  detail: PackageDetail;
  standId: number;
  direction: TrackDirection;
  locale: Locale;
}) {
  const t = useTranslations('packages');
  const tCourse = useTranslations('common.course');
  const stand = detail.stands.find((s) => s.standId === standId);
  if (!stand) return null;
  return (
    <section aria-labelledby="bundle-seats-heading" className="mt-8 space-y-4 border-t border-rule pt-8">
      <h2 id="bundle-seats-heading" tabIndex={-1} className="text-[1.4rem] font-semibold text-ink">
        {t('queueHeading')}
      </h2>
      <p className="max-w-[65ch] text-base text-ink">
        {t('waitlistStandBlocked', { stands: tCourse(standNameKey(stand.code, direction)) })}
      </p>
      <PackageAlternatives detail={detail} blockedStandIds={[standId]} direction={direction} locale={locale} />
    </section>
  );
}
