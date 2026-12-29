import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { Reveal } from '@/ui/motion';
import { Term } from '@/ui/term';
import {
  StepSeatIllustration,
  StepStandIllustration,
  StepTicketIllustration,
} from './how-to-buy-illustrations';

export async function HowToBuySection({
  holdMinutes = DEFAULT_BOOKING_LIMITS.holdMinutes,
}: { holdMinutes?: number } = {}) {
  const t = await getTranslations('home');

  const steps = [
    { number: '1', title: t('s1'), body: t('s1b'), illustration: <StepStandIllustration /> },
    { number: '2', title: t('s2'), body: t('s2b', { minutes: holdMinutes }), illustration: <StepSeatIllustration /> },
    { number: '3', title: t('s3'), body: t('s3b'), illustration: <StepTicketIllustration /> },
  ];

  return (
    <section
      id="how-to-buy"
      tabIndex={-1}
      aria-labelledby="how-to-buy-heading"
      className="pt-20 min-[900px]:pt-28"
    >
      <Reveal variant="draw" className="mb-8 border-t border-rule">
        <span className="block" />
      </Reveal>
      <h2
        id="how-to-buy-heading"
        className="text-[clamp(2rem,3.6vw,3rem)] font-semibold text-ink"
      >
        {t('howTitle')}
      </h2>

      <Reveal as="ol" variant="rise" stagger className="mt-10 grid list-none grid-cols-1 gap-10 p-0 min-[900px]:grid-cols-3 min-[900px]:gap-12">
        {steps.map((step) => (
          <li key={step.number} className="min-w-0">
            {step.illustration}
            <span
              aria-hidden="true"
              className="mb-2 block text-[2.4rem] leading-none font-medium tracking-[-0.04em] text-ink tabular-nums"
            >
              {step.number}
            </span>
            <h3 className="mb-2 text-[1.3rem] font-semibold text-ink">
              {step.title}
            </h3>
            <p className="max-w-[36ch] text-muted">{step.body}</p>
          </li>
        ))}
      </Reveal>

      <div className="mt-8 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted">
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
