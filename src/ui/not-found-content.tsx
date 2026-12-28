import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { PageTransition } from '@/ui/page-transition';

export async function NotFoundContent() {
  const t = await getTranslations('notFound');

  return (
    <PageTransition>
      <section className="mx-auto w-[min(1240px,100%-36px)] py-16 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-24">
        <div className="rr-prose border-t-[6px] border-ink pt-8">
          <h1
            tabIndex={-1}
            className="text-[clamp(2rem,4vw,3.2rem)] font-semibold text-ink"
          >
            {t('heading')}
          </h1>
          <p className="mt-4 text-[1.1rem] text-muted">{t('description')}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/season"
              transitionTypes={['nav-forward']}
              className={buttonClasses('primary')}
            >
              {t('backSeason')}
            </Link>
            <Link
              href="/"
              transitionTypes={['nav-back']}
              className={buttonClasses('quiet')}
            >
              {t('backHome')}
            </Link>
            <Link
              href="/help"
              transitionTypes={['nav-forward']}
              className={buttonClasses('quiet')}
            >
              {t('helpLink')}
            </Link>
          </div>
        </div>
      </section>
    </PageTransition>
  );
}
