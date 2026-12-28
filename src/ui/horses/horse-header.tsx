import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import { japaneseNameFor } from '@/lib/japanese-name';
import type { getHorse } from '@/modules/catalog';
import { ProperName, resolveProperName } from '@/ui/proper-name';
import { Silk } from '@/ui/silk';
import { SourceLink } from '@/ui/source-link';
import { isWinlessHorse } from './horse-filters';
import { resolveHorseSexKey } from './horse-sex';
import '@/ui/courses/catalog-badges.css';

export type HorseDetail = NonNullable<Awaited<ReturnType<typeof getHorse>>>;

export interface HorseHeaderProps {
  horse: HorseDetail;
  locale: Locale;
}

export function HorseHeader({ horse, locale }: HorseHeaderProps) {
  const t = useTranslations('horses');
  const nameJa = japaneseNameFor(horse.nameJa, horse.country, locale);
  const displayName = resolveProperName({
    nameEn: horse.name,
    nameJa,
    locale,
  }).primary;
  const winless = isWinlessHorse(horse);
  const sexKey = resolveHorseSexKey(horse);

  return (
    <header className="pt-6 pb-8 min-[900px]:pt-8 min-[900px]:pb-10">
      <Link
        href="/horses"
        transitionTypes={['nav-back']}
        className="inline-flex min-h-[44px] items-center gap-2 text-base text-ink underline hover:bg-mist"
      >
        <span aria-hidden="true">←</span>
        <span>{t('backToList')}</span>
      </Link>

      <div className="mt-5 grid grid-cols-1 items-start gap-6 min-[768px]:grid-cols-[168px_minmax(0,1fr)] min-[768px]:gap-10">
        <figure className="inline-flex flex-row items-center gap-4 min-[768px]:flex-col min-[768px]:items-start min-[768px]:gap-2">
          <Silk
            pattern={horse.silkPattern}
            colorA={horse.silkColorA}
            colorB={horse.silkColorB}
            size={112}
            horseName={displayName}
            transitionSlug={horse.slug}
            className="h-20 w-20 min-[768px]:h-28 min-[768px]:w-28"
          />
          <figcaption className="text-[0.9rem] text-muted">{t('silkCaption')}</figcaption>
        </figure>

        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2.5">
            <span
              className={
                horse.active
                  ? 'inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-surface px-2.5 py-0.5 text-[0.9rem] font-medium text-ink'
                  : 'inline-flex min-h-[28px] items-center rounded-[4px] border border-field bg-mist px-2.5 py-0.5 text-[0.9rem] font-medium text-ink'
              }
            >
              {horse.active ? t('activeStatus') : t('retiredStatus')}
            </span>
            {horse.legend ? (
              <span className="rr-badge-solid inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-ink px-2.5 py-0.5 text-[0.9rem] font-medium text-paper">
                {t('legendBadge')}
              </span>
            ) : null}
          </div>

          <h1
            tabIndex={-1}
            className="text-[clamp(2.1rem,4.4vw,3.5rem)] leading-[1.1] font-semibold break-words text-ink"
          >
            <ProperName
              nameEn={horse.name}
              nameJa={nameJa}
              layout="stacked"
              locale={locale}
            />
          </h1>

          <dl className="mt-6 grid grid-cols-1 gap-x-6 gap-y-4 border-y border-rule py-5 min-[540px]:grid-cols-2 min-[1024px]:grid-cols-4">
            <div>
              <dt className="text-[0.9rem] text-muted">{t('countryLabel')}</dt>
              <dd className="mt-1 font-medium text-ink">{t(`countries.${horse.country}`)}</dd>
            </div>
            <div>
              <dt className="text-[0.9rem] text-muted">{t('foaledLabel')}</dt>
              <dd className="mt-1 font-medium text-ink tabular-nums">{horse.foaledYear}</dd>
            </div>
            <div>
              <dt className="text-[0.9rem] text-muted">{t('sexLabel')}</dt>
              <dd className="mt-1 font-medium text-ink">{t(`sex.${sexKey}`)}</dd>
            </div>
            <div>
              <dt className="text-[0.9rem] text-muted">{t('recordLabel')}</dt>
              <dd className="mt-1 font-medium text-ink tabular-nums">
                <span>{t('recordSummary', { wins: horse.wins, starts: horse.starts })}</span>
                {horse.recordAsOf ? (
                  <span className="mt-0.5 block text-[0.9rem] font-normal text-muted">
                    {t('recordAsOf', { date: formatShortDate(horse.recordAsOf, locale) })}
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>

          {winless ? (
            <div className="rr-prose mt-6 border-l-[4px] border-ink bg-mist px-5 py-4">
              <p className="font-semibold text-ink">{t('winlessNoteTitle')}</p>
              <p className="mt-1 text-base text-ink">
                {t('winlessNoteBody', { starts: horse.starts })}
              </p>
            </div>
          ) : null}

          <div className="mt-4">
            <SourceLink href={horse.sourceUrl} />
          </div>
        </div>
      </div>
    </header>
  );
}
