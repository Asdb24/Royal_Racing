import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { Term } from '@/ui/term';

export async function HowToBuySection() {
  const t = await getTranslations('home');

  const steps = [
    { number: '1', title: t('s1'), body: t('s1b') },
    { number: '2', title: t('s2'), body: t('s2b') },
    { number: '3', title: t('s3'), body: t('s3b') },
  ];

  return (
    <section
      id="how-to-buy"
      tabIndex={-1}
      aria-labelledby="how-to-buy-heading"
      className="pt-20 min-[900px]:pt-28"
    >
      <h2
        id="how-to-buy-heading"
        className="text-[clamp(2rem,3.6vw,3rem)] font-semibold text-ink"
      >
        {t('howTitle')}
      </h2>

      <ol className="mt-10 grid list-none grid-cols-1 gap-10 p-0 min-[900px]:grid-cols-3 min-[900px]:gap-12">
        {steps.map((step) => (
          <li key={step.number}>
            <span
              aria-hidden="true"
              className="mb-4 block text-[3.4rem] leading-none font-medium tracking-[-0.04em] text-ink tabular-nums"
            >
              {step.number}
            </span>
            <h3 className="mb-2 text-[1.3rem] font-semibold text-ink">
              {step.title}
            </h3>
            <p className="max-w-[36ch] text-muted">{step.body}</p>
          </li>
        ))}
      </ol>

      <div className="mt-8 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted [&_button_span[aria-hidden]]:!h-[22px] [&_button_span[aria-hidden]]:!w-[22px] [&_button_span[aria-hidden]]:!text-[16px]">
        <span>{t('termsHint')}</span>
        <Term term="g1" />
        <Term term="turf" />
        <Term term="dirt" />
        <Term term="furlong" />
      </div>

      <p className="mt-6">
        <Link
          href="/glossary"
          transitionTypes={['nav-forward']}
          className={buttonClasses('quiet')}
        >
          {t('glossaryLink')}
        </Link>
      </p>
    </section>
  );
}
