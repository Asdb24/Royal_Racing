import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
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
      <section
        className="text-white"
        style={{
          background:
            'repeating-linear-gradient(90deg, var(--color-turf) 0 64px, var(--color-turf-stripe) 64px 128px)',
        }}
      >
        <div className="mx-auto max-w-[1240px] px-4 py-12 sm:px-5 sm:py-16 md:px-6 lg:px-10 lg:py-20">
          <div className="max-w-2xl">
            <div className="mb-6 flex items-center gap-4">
              <Logo size={52} onDark decorative className="shrink-0" />
              <span className="inline-block rounded-md bg-ink px-3 py-1 text-sm font-semibold text-white">
                {t('eyebrow')}
              </span>
            </div>
            <h1 className="text-4xl font-bold leading-[1.06] tracking-[-0.025em] text-white sm:text-5xl">
              {t('title')}
            </h1>
            <p className="mt-4 text-lg leading-relaxed text-white sm:text-xl">
              {t('subtitle')}
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/season"
                className="inline-flex items-center justify-center rounded-[10px] bg-pick px-[22px] py-[13px] font-bold text-ink transition-colors hover:bg-white"
              >
                {t('primaryCta')}
              </Link>
              <Link
                href="/venues"
                className="inline-flex items-center justify-center rounded-[10px] px-[18px] py-[11px] font-bold text-white ring-2 ring-inset ring-white transition-colors hover:bg-white hover:text-ink"
              >
                {t('secondaryCta')}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1240px] px-4 py-10 sm:px-5 sm:py-14 md:px-6 lg:px-10">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-[-0.01em] text-ink">
            {t('sectionsHeading')}
          </h2>
          <p className="mt-2 text-base leading-relaxed text-ink">
            {t('demoNote')}
          </p>
        </div>

        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          {CORE_SECTIONS.map((section) => (
            <Link
              key={section.href}
              href={section.href}
              className="group flex flex-col justify-between rounded-[18px] border border-line bg-white p-6 transition-colors hover:border-turf"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-xl font-bold text-ink group-hover:text-turf">
                    {t(`sections.${section.titleKey}`)}
                  </h3>
                  <span className="shrink-0 rounded-md border border-line bg-page px-2.5 py-0.5 text-xs font-semibold text-ink">
                    {t('statusLabel')}
                  </span>
                </div>
                <p className="mt-2 text-base leading-relaxed text-ink">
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
