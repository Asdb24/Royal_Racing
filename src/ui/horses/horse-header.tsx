import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { getHorse } from '@/modules/catalog';
import { ProperName, resolveProperName } from '@/ui/proper-name';
import { Silk } from '@/ui/silk';
import { SourceLink } from '@/ui/source-link';
import { isWinlessHorse } from './horse-filters';
import '@/ui/courses/catalog-badges.css';

export type HorseDetail = NonNullable<Awaited<ReturnType<typeof getHorse>>>;

export interface HorseHeaderProps {
  horse: HorseDetail;
  locale: Locale;
}

export function HorseHeader({ horse, locale }: HorseHeaderProps) {
  const t = useTranslations('horses');
  const displayName = resolveProperName({
    nameEn: horse.name,
    nameJa: horse.nameJa,
    locale,
  }).primary;
  const winless = isWinlessHorse(horse);

  return (
    <header className="pt-8 pb-10">
      <Link
        href="/horses"
        transitionTypes={['nav-back']}
        className="inline-flex min-h-[44px] items-center gap-2 text-ink underline hover:bg-mist"
      >
        <span aria-hidden="true">←</span>
        <span>{t('backToList')}</span>
      </Link>

      <div className="mt-5 grid grid-cols-1 items-start gap-8 min-[768px]:grid-cols-[160px_minmax(0,1fr)] min-[768px]:gap-10">
        <div className="flex flex-col items-start">
          <Silk
            pattern={horse.silkPattern}
            colorA={horse.silkColorA}
            colorB={horse.silkColorB}
            size={128}
            horseName={displayName}
            transitionSlug={horse.slug}
            caption={t('silkCaption')}
          />
        </div>

        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2.5">
            <span
              className={
                horse.active
                  ? 'inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-surface px-2.5 py-0.5 text-sm font-medium text-ink'
                  : 'inline-flex min-h-[28px] items-center rounded-[4px] border border-field bg-mist px-2.5 py-0.5 text-sm font-medium text-ink'
              }
            >
              {horse.active ? t('activeStatus') : t('retiredStatus')}
            </span>
            {horse.legend ? (
              <span className="rr-badge-solid inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-ink px-2.5 py-0.5 text-sm font-medium text-paper">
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
              nameJa={horse.nameJa}
              layout="stacked"
              locale={locale}
            />
          </h1>

          <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-y border-rule py-5 min-[768px]:grid-cols-4">
            <div>
              <dt className="text-sm text-muted">{t('countryLabel')}</dt>
              <dd className="mt-1 font-medium text-ink">{t(`countries.${horse.country}`)}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{t('foaledLabel')}</dt>
              <dd className="mt-1 font-medium text-ink tabular-nums">{horse.foaledYear}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{t('sexLabel')}</dt>
              <dd className="mt-1 font-medium text-ink">{t(`sex.${horse.sex}`)}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{t('recordLabel')}</dt>
              <dd className="mt-1 font-medium text-ink tabular-nums">
                <span>{t('recordSummary', { wins: horse.wins, starts: horse.starts })}</span>
                {horse.recordAsOf ? (
                  <span className="mt-0.5 block text-xs font-normal text-muted">
                    {t('recordAsOf', { date: formatShortDate(horse.recordAsOf, locale) })}
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>

          {winless ? (
            <div className="rr-prose mt-6 border-l-[4px] border-ink bg-mist px-5 py-4">
              <p className="font-semibold text-ink">{t('winlessNoteTitle')}</p>
              <p className="mt-1 text-sm text-ink">
                {t('winlessNoteBody', { starts: horse.starts })}
              </p>
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="text-sm text-muted">{t('sourceLabel')}</span>
            <SourceLink href={horse.sourceUrl} />
          </div>
        </div>
      </div>
    </header>
  );
}
