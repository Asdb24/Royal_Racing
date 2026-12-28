import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import { japaneseNameFor } from '@/lib/japanese-name';
import type { listHorses } from '@/modules/catalog';
import { CatalogFlipList } from '@/ui/courses';
import { ProperName } from '@/ui/proper-name';
import { Silk } from '@/ui/silk';
import '@/ui/courses/catalog-badges.css';

export type HorseListItem = Awaited<ReturnType<typeof listHorses>>[number];

export interface HorseListProps {
  horses: readonly HorseListItem[];
  locale: Locale;
}

export function HorseList({ horses, locale }: HorseListProps) {
  const t = useTranslations('horses');

  return (
    <div className="mt-4 min-[768px]:mt-6">
      <p className="rr-prose text-[0.9rem] text-muted">{t('silkListNote')}</p>

      <div
        aria-hidden="true"
        className="mt-5 hidden grid-cols-[56px_minmax(0,1fr)_130px_145px_200px] gap-4 border-b border-ink pb-2 text-[0.9rem] font-semibold text-ink min-[900px]:grid"
      >
        <span />
        <span>{t('heading')}</span>
        <span>{t('countryLabel')}</span>
        <span>{t('statusLabel')}</span>
        <span className="text-right">{t('recordLabel')}</span>
      </div>

      <CatalogFlipList
        listId="horses"
        itemKeys={horses.map((h) => h.slug)}
        variant="silk"
        className="mt-3 list-none border-b border-rule p-0 min-[900px]:mt-0"
      >
        {horses.map((horse, index) => (
          <li
            key={horse.slug}
            data-flip-key={horse.slug}
            data-stagger-immediate={index < 2 ? '1' : undefined}
            data-stagger-slot={index >= 2 ? String((index - 2) % 6) : undefined}
            className="border-t border-rule"
          >
            <Link
              href={`/horses/${horse.slug}`}
              transitionTypes={['nav-forward']}
              className="group grid min-h-[84px] grid-cols-[48px_minmax(0,1fr)] items-center gap-4 py-4 text-ink no-underline min-[900px]:grid-cols-[56px_minmax(0,1fr)_130px_145px_200px]"
            >
              <div className="rr-cat-mark flex shrink-0 items-center justify-center">
                <Silk
                  pattern={horse.silkPattern}
                  colorA={horse.silkColorA}
                  colorB={horse.silkColorB}
                  size="md"
                  decorative
                  transitionSlug={horse.slug}
                />
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[1.2rem] leading-[1.25] font-semibold break-words text-ink group-hover:underline">
                    <ProperName
                      nameEn={horse.name}
                      nameJa={japaneseNameFor(horse.nameJa, horse.country, locale)}
                      layout="stacked"
                      locale={locale}
                    />
                  </h2>
                  {horse.legend ? (
                    <span className="rr-badge-solid inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-ink px-2.5 py-0.5 text-[0.9rem] font-medium text-paper whitespace-nowrap">
                      {t('legendBadge')}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-[0.9rem] text-muted tabular-nums min-[900px]:hidden">
                  <span>{t(`countries.${horse.country}`)}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{horse.active ? t('activeStatus') : t('retiredStatus')}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{t('recordSummary', { wins: horse.wins, starts: horse.starts })}</span>
                  {horse.recordAsOf ? (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>{t('recordAsOf', { date: formatShortDate(horse.recordAsOf, locale) })}</span>
                    </>
                  ) : null}
                </p>
              </div>

              <span className="hidden text-[0.9rem] text-ink min-[900px]:block">
                {t(`countries.${horse.country}`)}
              </span>

              <span className="hidden text-[0.9rem] min-[900px]:block">
                <span
                  className={
                    horse.active
                      ? 'inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-surface px-2.5 py-0.5 text-[0.9rem] font-medium text-ink whitespace-nowrap'
                      : 'inline-flex min-h-[28px] items-center rounded-[4px] border border-field bg-mist px-2.5 py-0.5 text-[0.9rem] font-medium text-ink whitespace-nowrap'
                  }
                >
                  {horse.active ? t('activeStatus') : t('retiredStatus')}
                </span>
              </span>

              <div className="hidden text-right min-[900px]:block">
                <span className="block font-medium text-ink tabular-nums">
                  {t('recordSummary', { wins: horse.wins, starts: horse.starts })}
                </span>
                {horse.recordAsOf ? (
                  <span className="mt-0.5 block text-[0.9rem] text-muted tabular-nums">
                    {t('recordAsOf', { date: formatShortDate(horse.recordAsOf, locale) })}
                  </span>
                ) : (
                  <span className="mt-0.5 block text-[0.9rem] text-muted tabular-nums">
                    {t('foaledLabel')} {horse.foaledYear}
                  </span>
                )}
              </div>
            </Link>
          </li>
        ))}
      </CatalogFlipList>
    </div>
  );
}
