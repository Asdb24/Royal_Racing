import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import { japaneseNameFor } from '@/lib/japanese-name';
import { Reveal } from '@/ui/motion';
import { ProperName } from '@/ui/proper-name';
import { Silk } from '@/ui/silk';
import { sortMountsChronologically } from './featured-mount';
import type { JockeyDetail } from './jockey-list';
import '@/ui/courses/catalog-badges.css';
import '@/ui/courses/catalog-motion.css';

export interface JockeyMountsProps {
  jockey: JockeyDetail;
  locale: Locale;
}

export function JockeyMounts({ jockey, locale }: JockeyMountsProps) {
  const t = useTranslations('jockeys');
  const tHorses = useTranslations('horses');
  const mounts = sortMountsChronologically(jockey.horses);

  return (
    <section aria-labelledby="jockey-mounts-heading" className="border-t border-rule pt-8 pb-4 min-[900px]:py-10">
      <Reveal variant="draw" className="rr-section-rule">
        <span aria-hidden="true" className="block h-full w-full" />
      </Reveal>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="jockey-mounts-heading" className="text-[1.6rem] font-semibold text-ink">
          {t('horsesHeading')}
        </h2>
        <span className="text-[0.9rem] text-muted tabular-nums">
          {t('mountsCount', { count: mounts.length })}
        </span>
      </div>

      {mounts.length === 0 ? (
        <p className="rr-prose mt-4 text-muted">{t('noMountsNote')}</p>
      ) : (
        <ol className="rr-chrono-list mt-5 list-none border-b border-rule p-0">
          {mounts.map((horse) => (
            <li
              key={horse.slug}
              className="rr-chrono-item border-t border-rule"
            >
              <Link
                href={`/horses/${horse.slug}`}
                transitionTypes={['nav-forward']}
                className="group grid min-h-[76px] grid-cols-[56px_44px_minmax(0,1fr)] items-center gap-3 py-3.5 text-ink no-underline min-[768px]:grid-cols-[72px_48px_minmax(0,1fr)_auto] min-[768px]:gap-4"
              >
                <span className="rr-history-year text-[1.05rem] font-semibold text-ink tabular-nums">
                  {horse.foaledYear}
                </span>

                <div className="flex shrink-0 items-center justify-center">
                  <Silk
                    pattern={horse.silkPattern}
                    colorA={horse.silkColorA}
                    colorB={horse.silkColorB}
                    size="sm"
                    decorative
                    transitionSlug={horse.slug}
                  />
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[1.15rem] leading-[1.25] font-semibold break-words text-ink group-hover:underline">
                      <ProperName
                        nameEn={horse.name}
                        nameJa={japaneseNameFor(horse.nameJa, horse.country, locale)}
                        layout="stacked"
                        locale={locale}
                      />
                    </span>
                    {horse.legend ? (
                      <span className="rr-badge-solid inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-ink px-2.5 py-0.5 text-[0.9rem] font-medium text-paper whitespace-nowrap">
                        {tHorses('legendBadge')}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-[0.9rem] text-muted tabular-nums">
                    <span>{tHorses(`countries.${horse.country}`)}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{tHorses('foaledLabel')} {horse.foaledYear}</span>
                  </p>
                </div>

                <div className="col-start-3 text-left text-[0.9rem] min-[768px]:col-start-4 min-[768px]:text-right">
                  <span className="font-medium text-ink tabular-nums">
                    {tHorses('recordSummary', { wins: horse.wins, starts: horse.starts })}
                  </span>
                  {horse.recordAsOf ? (
                    <span className="mt-0.5 block text-[0.9rem] text-muted tabular-nums">
                      {tHorses('recordAsOf', { date: formatShortDate(horse.recordAsOf, locale) })}
                    </span>
                  ) : null}
                </div>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
