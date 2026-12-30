import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';

export function MarketRaceDayLink({
  count,
  raceDaySlug,
}: {
  count: number;
  raceDaySlug: string;
}) {
  const t = useTranslations('resale.market.raceDay');
  if (count <= 0) return null;

  return (
    <section
      aria-labelledby="race-day-resale-heading"
      className="mt-8 flex flex-col gap-3 border-l-4 border-ink bg-mist px-5 py-4 min-[640px]:flex-row min-[640px]:items-center min-[640px]:justify-between"
    >
      <p id="race-day-resale-heading" className="min-w-0 flex-1 text-base font-medium text-ink">
        {t('availableLine', { count })}
      </p>
      <Link
        href={`/resale?raceDay=${encodeURIComponent(raceDaySlug)}`}
        transitionTypes={['nav-forward']}
        className={buttonClasses('quiet')}
      >
        {t('browseLink')}
      </Link>
    </section>
  );
}
