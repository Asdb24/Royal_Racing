import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { japaneseNameFor } from '@/lib/japanese-name';
import type { getJockey } from '@/modules/catalog';
import { CatalogFlipList } from '@/ui/courses';
import { ProperName, resolveProperName } from '@/ui/proper-name';
import { Silk } from '@/ui/silk';
import { pickFeaturedMount, sortMountsForDisplay } from './featured-mount';

export type JockeyDetail = NonNullable<Awaited<ReturnType<typeof getJockey>>>;

export interface JockeyListProps {
  jockeys: readonly JockeyDetail[];
  locale: Locale;
}

function localizedBio(locale: Locale, jockey: JockeyDetail): string {
  if (locale === 'ja') return jockey.noteJa;
  if (locale === 'vi') return jockey.noteVi;
  return jockey.noteEn;
}

export function JockeyList({ jockeys, locale }: JockeyListProps) {
  const t = useTranslations('jockeys');

  return (
    <div className="mt-4 min-[768px]:mt-6">
      <p className="rr-prose text-[0.9rem] text-muted">{t('silkListNote')}</p>

      <CatalogFlipList
        listId="jockeys"
        itemKeys={jockeys.map((j) => j.slug)}
        variant="ledger"
        className="mt-4 list-none border-b border-rule p-0 min-[768px]:mt-5"
      >
        {jockeys.map((jockey, index) => {
          const featured = pickFeaturedMount(jockey.horses);
          const rankedMounts = sortMountsForDisplay(jockey.horses);
          const visibleMounts = rankedMounts.slice(0, 4);
          const extraCount = rankedMounts.length - visibleMounts.length;
          const featuredName = featured
            ? resolveProperName({ nameEn: featured.name, nameJa: featured.nameJa, locale }).primary
            : null;

          return (
            <li
              key={jockey.slug}
              data-flip-key={jockey.slug}
              data-stagger-immediate={index < 2 ? '1' : undefined}
              data-stagger-slot={index >= 2 ? String((index - 2) % 6) : undefined}
              className="grid grid-cols-[52px_minmax(0,1fr)] items-start gap-4 border-t border-rule py-5 min-[768px]:grid-cols-[64px_minmax(0,1fr)] min-[768px]:gap-6 min-[768px]:py-6"
            >
              <div className="rr-cat-mark flex shrink-0 items-center justify-center pt-1">
                {featured ? (
                  <Silk
                    pattern={featured.silkPattern}
                    colorA={featured.silkColorA}
                    colorB={featured.silkColorB}
                    size="md"
                    decorative
                    transitionSlug={`jockey-${jockey.slug}`}
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-12 w-12 items-center justify-center rounded-[6px] border border-dashed border-field bg-mist text-[0.9rem] text-muted"
                  >
                    —
                  </span>
                )}
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h2 className="text-[1.35rem] leading-[1.2] font-semibold text-ink">
                    <Link
                      href={`/jockeys/${jockey.slug}`}
                      transitionTypes={['nav-forward']}
                      className="inline-flex min-h-[44px] items-center break-words text-ink no-underline hover:underline"
                    >
                      <ProperName
                        nameEn={jockey.name}
                        nameJa={jockey.nameJa}
                        layout="inline"
                        locale={locale}
                      />
                    </Link>
                  </h2>
                  <span className="text-[0.9rem] text-muted">{t(`countries.${jockey.country}`)}</span>
                </div>

                {featuredName ? (
                  <p className="text-[0.9rem] text-muted">
                    {t('silkCaptionWithMount', { horse: featuredName })}
                  </p>
                ) : null}

                <p className="rr-prose mt-2 text-base text-ink">{localizedBio(locale, jockey)}</p>

                {visibleMounts.length > 0 ? (
                  <div className="mt-3">
                    <p className="sr-only">{t('horsesHeading')}</p>
                    <ul className="flex list-none flex-wrap items-center gap-2 p-0">
                      {visibleMounts.map((mount) => (
                        <li key={mount.slug}>
                          <Link
                            href={`/horses/${mount.slug}`}
                            transitionTypes={['nav-forward']}
                            className="inline-flex min-h-[44px] items-center rounded-[6px] border border-field bg-surface px-3.5 py-1.5 text-[0.9rem] font-medium text-ink no-underline hover:bg-mist"
                          >
                            <ProperName
                              nameEn={mount.name}
                              nameJa={japaneseNameFor(mount.nameJa, mount.country, locale)}
                              layout="inline"
                              locale={locale}
                            />
                          </Link>
                        </li>
                      ))}
                      {extraCount > 0 ? (
                        <li>
                          <Link
                            href={`/jockeys/${jockey.slug}`}
                            transitionTypes={['nav-forward']}
                            className="inline-flex min-h-[44px] items-center px-2 text-[0.9rem] font-medium text-ink underline hover:bg-mist"
                          >
                            {t('moreMountsNote', { count: extraCount })}
                          </Link>
                        </li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </CatalogFlipList>
    </div>
  );
}
