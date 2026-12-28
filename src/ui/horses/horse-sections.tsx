import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { Reveal } from '@/ui/motion';
import { ProperName } from '@/ui/proper-name';
import { SourceLink } from '@/ui/source-link';
import type { HorseDetail } from './horse-header';
import '@/ui/courses/catalog-motion.css';

function pickLocaleText(locale: Locale, en: string, ja: string, vi: string): string {
  if (locale === 'ja') return ja;
  if (locale === 'vi') return vi;
  return en;
}

export function HorseTitles({ horse, locale }: { horse: HorseDetail; locale: Locale }) {
  const t = useTranslations('horses');

  return (
    <section aria-labelledby="horse-titles-heading" className="border-t border-rule py-8 min-[900px]:py-10">
      <Reveal variant="draw" className="rr-section-rule">
        <span aria-hidden="true" className="block h-full w-full" />
      </Reveal>
      <h2 id="horse-titles-heading" className="text-[1.6rem] font-semibold text-ink">
        {t('titlesHeading')}
      </h2>

      {horse.titles.length === 0 ? (
        <p className="rr-prose mt-4 text-muted">{t('noTitlesNote')}</p>
      ) : (
        <ol className="rr-chrono-list mt-5 list-none border-b border-rule p-0">
          {horse.titles.map((title, index) => (
            <li
              key={`${title.year}-${title.titleEn}`}
              data-chrono-immediate={index < 4 ? '1' : undefined}
              className="rr-chrono-item grid grid-cols-[72px_minmax(0,1fr)] items-baseline gap-4 border-t border-rule py-3.5"
            >
              <span className="rr-history-year font-semibold text-ink tabular-nums">
                {title.year}
              </span>
              <span className="text-ink">
                {pickLocaleText(locale, title.titleEn, title.titleJa, title.titleVi)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function HorseJockeys({ horse, locale }: { horse: HorseDetail; locale: Locale }) {
  const t = useTranslations('horses');

  return (
    <section aria-labelledby="horse-jockeys-heading" className="border-t border-rule py-8 min-[900px]:py-10">
      <h2 id="horse-jockeys-heading" className="text-[1.6rem] font-semibold text-ink">
        {t('jockeysHeading')}
      </h2>

      {horse.jockeys.length === 0 ? (
        <p className="rr-prose mt-4 text-muted">{t('noJockeysNote')}</p>
      ) : (
        <ul className="rr-chip-fan mt-5 flex list-none flex-wrap gap-2.5 p-0">
          {horse.jockeys.map((jockey) => (
            <li key={jockey.slug}>
              <Link
                href={`/jockeys/${jockey.slug}`}
                transitionTypes={['nav-forward']}
                className="inline-flex min-h-[44px] items-center rounded-[6px] border border-field bg-surface px-4 py-2 font-medium text-ink no-underline hover:bg-mist"
              >
                <ProperName
                  nameEn={jockey.name}
                  nameJa={jockey.nameJa}
                  layout="inline"
                  locale={locale}
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function HorseEvents({ horse, locale }: { horse: HorseDetail; locale: Locale }) {
  const t = useTranslations('horses');

  return (
    <section aria-labelledby="horse-events-heading" className="border-t border-rule pt-8 pb-4 min-[900px]:py-10">
      <Reveal variant="draw" className="rr-section-rule">
        <span aria-hidden="true" className="block h-full w-full" />
      </Reveal>
      <h2 id="horse-events-heading" className="text-[1.6rem] font-semibold text-ink">
        {t('historyHeading')}
      </h2>

      {horse.events.length === 0 ? (
        <p className="rr-prose mt-4 text-muted">{t('noEventsNote')}</p>
      ) : (
        <ol className="rr-chrono-list mt-5 list-none border-b border-rule p-0">
          {horse.events.map((event) => (
            <li
              key={event.id}
              className="rr-chrono-item border-t border-rule py-5"
            >
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="rr-history-year text-[1.2rem] font-semibold text-ink tabular-nums">
                  {event.year}
                </span>
                <Link
                  href={`/venues/${event.venueSlug}#year-${event.year}`}
                  transitionTypes={['nav-forward']}
                  className="inline-flex min-h-[44px] items-center font-medium text-ink underline hover:bg-mist"
                >
                  <ProperName
                    nameEn={event.venueNameEn}
                    nameJa={event.venueNameJa}
                    layout="inline"
                    locale={locale}
                  />
                </Link>
              </div>
              <h3 className="rr-prose mt-1 text-[1.15rem] font-semibold text-ink">
                {pickLocaleText(locale, event.titleEn, event.titleJa, event.titleVi)}
              </h3>
              <p className="rr-prose mt-1.5 text-muted">
                {pickLocaleText(locale, event.summaryEn, event.summaryJa, event.summaryVi)}
              </p>
              <div className="mt-2">
                <SourceLink href={event.sourceUrl} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
