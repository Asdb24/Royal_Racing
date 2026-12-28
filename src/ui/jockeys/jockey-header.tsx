import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { ProperName, resolveProperName } from '@/ui/proper-name';
import { Silk } from '@/ui/silk';
import { SourceLink } from '@/ui/source-link';
import { pickFeaturedMount } from './featured-mount';
import type { JockeyDetail } from './jockey-list';

export interface JockeyHeaderProps {
  jockey: JockeyDetail;
  locale: Locale;
}

function localizedBio(locale: Locale, jockey: JockeyDetail): string {
  if (locale === 'ja') return jockey.noteJa;
  if (locale === 'vi') return jockey.noteVi;
  return jockey.noteEn;
}

export function JockeyHeader({ jockey, locale }: JockeyHeaderProps) {
  const t = useTranslations('jockeys');
  const featured = pickFeaturedMount(jockey.horses);
  const featuredName = featured
    ? resolveProperName({ nameEn: featured.name, nameJa: featured.nameJa, locale }).primary
    : null;

  return (
    <header className="pt-6 pb-8 min-[900px]:pt-8 min-[900px]:pb-10">
      <Link
        href="/jockeys"
        transitionTypes={['nav-back']}
        className="inline-flex min-h-[44px] items-center gap-2 text-base text-ink underline hover:bg-mist"
      >
        <span aria-hidden="true">←</span>
        <span>{t('backToList')}</span>
      </Link>

      <div className="mt-5 grid grid-cols-1 items-start gap-6 min-[768px]:grid-cols-[240px_minmax(0,1fr)] min-[768px]:gap-10">
        <div className="flex flex-col items-start">
          {featured && featuredName ? (
            <figure className="inline-flex flex-row items-center gap-4 min-[768px]:flex-col min-[768px]:items-start min-[768px]:gap-2">
              <Silk
                pattern={featured.silkPattern}
                colorA={featured.silkColorA}
                colorB={featured.silkColorB}
                size={112}
                title={t('silkCaptionWithMount', { horse: featuredName })}
                transitionSlug={`jockey-${jockey.slug}`}
                className="h-20 w-20 min-[768px]:h-28 min-[768px]:w-28"
              />
              <figcaption className="text-[0.9rem] text-muted text-balance">
                {t('silkCaptionWithMount', { horse: featuredName })}
              </figcaption>
            </figure>
          ) : (
            <div className="flex h-32 w-32 items-center justify-center rounded-[6px] border border-dashed border-field bg-mist px-3 text-center text-[0.9rem] text-muted">
              {t('silkCaptionNone')}
            </div>
          )}
        </div>

        <div className="min-w-0">
          <p className="mb-2 text-[0.9rem] text-muted">
            {t(`countries.${jockey.country}`)}
          </p>

          <h1
            tabIndex={-1}
            className="text-[clamp(2.1rem,4.4vw,3.5rem)] leading-[1.1] font-semibold break-words text-ink"
          >
            <ProperName
              nameEn={jockey.name}
              nameJa={jockey.nameJa}
              layout="stacked"
              locale={locale}
            />
          </h1>

          <div className="rr-prose mt-5 border-t border-rule pt-5">
            <h2 className="text-[0.9rem] font-semibold text-muted">{t('bioHeading')}</h2>
            <p className="mt-2 text-[1.05rem] text-ink">{localizedBio(locale, jockey)}</p>
          </div>

          <div className="mt-4">
            <SourceLink href={jockey.sourceUrl} />
          </div>
        </div>
      </div>
    </header>
  );
}
