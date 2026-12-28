import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { Logo } from '@/ui/logo';

const CORE_SECTIONS = [
  { href: '/season', titleKey: 'seasonTitle', descKey: 'seasonDesc' },
  { href: '/horses', titleKey: 'horsesTitle', descKey: 'horsesDesc' },
  { href: '/jockeys', titleKey: 'jockeysTitle', descKey: 'jockeysDesc' },
  { href: '/venues', titleKey: 'venuesTitle', descKey: 'venuesDesc' },
] as const;

export default async function HomePage() {
  const t = await getTranslations('home');

  return (
    <>
      <section className="border-b border-line bg-white">
        <div className="mx-auto max-w-[1240px] px-4 py-12 sm:px-5 sm:py-16 md:px-6 lg:px-10 lg:py-20">
          <div className="max-w-[65ch]">
            <div className="mb-6 flex flex-wrap items-center gap-4">
              <Logo size={48} decorative className="shrink-0" />
              <span className="inline-block border-l-4 border-turf pl-3 text-base font-bold text-ink">
                {t('eyebrow')}
              </span>
            </div>
            <h1 className="text-4xl font-bold leading-[1.08] tracking-[-0.025em] text-ink sm:text-5xl">
              {t('title')}
            </h1>
            <p className="mt-4 text-lg leading-[1.6] text-ink sm:text-xl">
              {t('subtitle')}
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/season"
                className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] border-2 border-ink bg-pick px-[22px] py-[10px] font-bold text-ink transition-colors hover:bg-ink hover:text-white"
              >
                {t('primaryCta')}
              </Link>
              <Link href="/venues" className={buttonClasses('quiet')}>
                {t('secondaryCta')}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1240px] px-4 py-10 sm:px-5 sm:py-14 md:px-6 lg:px-10">
        <div className="max-w-[65ch]">
          <h2 className="text-2xl font-bold leading-[1.2] tracking-[-0.01em] text-ink">
            {t('sectionsHeading')}
          </h2>
          <p className="mt-2 text-base leading-[1.6] text-ink">
            {t('demoNote')}
          </p>
        </div>

        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          {CORE_SECTIONS.map((section) => (
            <Link
              key={section.href}
              href={section.href}
              className="group flex min-h-[44px] flex-col justify-between rounded-[12px] border border-line bg-white p-6 transition-colors hover:border-ink"
            >
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-xl font-bold text-ink underline-offset-4 group-hover:underline">
                    {t(`sections.${section.titleKey}`)}
                  </h3>
                  <span className="border border-line bg-page px-2.5 py-0.5 text-sm font-medium text-ink">
                    {t('statusLabel')}
                  </span>
                </div>
                <p className="mt-3 text-base leading-[1.6] text-ink">
                  {t(`sections.${section.descKey}`)}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
