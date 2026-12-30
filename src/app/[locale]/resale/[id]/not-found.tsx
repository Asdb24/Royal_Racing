import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { PageTransition } from '@/ui/page-transition';

export default async function ResaleListingNotFound() {
  const t = await getTranslations('resale.market.detail.notFound');

  return (
    <PageTransition>
      <section className="mx-auto w-[min(1120px,100%-36px)] py-16 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-24">
        <div className="rr-prose border-t-[4px] border-ink pt-8">
          <h1 tabIndex={-1} className="text-[clamp(1.9rem,4vw,2.75rem)] font-semibold text-ink">
            {t('heading')}
          </h1>
          <p className="mt-4 text-base text-muted">{t('body')}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/resale" className={buttonClasses('primary')}>
              {t('browseResale')}
            </Link>
            <Link href="/season" className={buttonClasses('quiet')}>
              {t('browseSeason')}
            </Link>
          </div>
        </div>
      </section>
    </PageTransition>
  );
}
