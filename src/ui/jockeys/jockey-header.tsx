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
    <header className="pt-8 pb-10">
      <Link
        href="/jockeys"
        transitionTypes={['nav-back']}
        className="inline-flex min-h-[44px] items-center gap-2 text-ink underline hover:bg-mist"
      >
        <span aria-hidden="true">←</span>
        <span>{t('backToList')}</span>
      </Link>

      <div className="mt-5 grid grid-cols-1 items-start gap-8 min-[768px]:grid-cols-[220px_minmax(0,1fr)] min-[768px]:gap-10">
        <div className="flex flex-col items-start">
          {featured && featuredName ? (
            <Silk
              pattern={featured.silkPattern}
              colorA={featured.silkColorA}
              colorB={featured.silkColorB}
              size={128}
              title={t('silkCaptionWithMount', { horse: featuredName })}
              transitionSlug={`jockey-${jockey.slug}`}
              caption={t('silkCaptionWithMount', { horse: featuredName })}
            />
          ) : (
            <div className="flex h-32 w-32 items-center justify-center rounded-[6px] border border-dashed border-field bg-mist px-3 text-center text-sm text-muted">
              {t('silkCaptionNone')}
            </div>
          )}
        </div>

        <div className="min-w-0">
          <p className="mb-2 text-sm text-muted">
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
            <h2 className="text-sm font-semibold text-muted">{t('bioHeading')}</h2>
            <p className="mt-2 text-[1.05rem] text-ink">{localizedBio(locale, jockey)}</p>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="text-sm text-muted">{t('sourceLabel')}</span>
            <SourceLink href={jockey.sourceUrl} />
          </div>
        </div>
      </div>
    </header>
  );
}
