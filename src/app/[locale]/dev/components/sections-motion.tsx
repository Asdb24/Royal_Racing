import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { Course } from '@/ui/course';
import {
  CountUp,
  CourseScrollScene,
  Parallax,
  Reveal,
  SplitHeading,
} from '@/ui/motion';
import { MOTION_SHOWCASE_COPY } from './showcase-motion-copy';

export function MotionSections({ locale }: { locale: Locale }) {
  const copy = MOTION_SHOWCASE_COPY[locale];

  const sceneSteps = [
    {
      code: 'bend' as const,
      name: copy.standBendName,
      sentence: copy.standBendSentence,
      priceText: formatMoney(4500, 'USD', locale),
      href: '#sec-motion-scene',
    },
    {
      code: 'main' as const,
      name: copy.standMainName,
      sentence: copy.standMainSentence,
      priceText: formatMoney(12000, 'USD', locale),
      href: '#sec-motion-scene',
    },
    {
      code: 'finish' as const,
      name: copy.standFinishName,
      sentence: copy.standFinishSentence,
      priceText: formatMoney(28000, 'USD', locale),
      href: '#sec-motion-scene',
    },
    {
      code: 'standing' as const,
      name: copy.standStandingName,
      sentence: copy.standStandingSentence,
      priceText: formatMoney(2500, 'USD', locale),
      href: '#sec-motion-scene',
    },
  ];

  return (
    <section
      id="sec-motion"
      aria-labelledby="sec-motion-heading"
      className="mt-16 border-t border-rule pt-10"
    >
      <h2 id="sec-motion-heading" className="text-[1.8rem] font-semibold text-ink">
        {copy.sectionHeading}
      </h2>
      <p className="rr-prose mt-3 text-muted">{copy.sectionIntro}</p>

      <div className="mt-10 border-t border-rule pt-8">
        <p className="text-sm text-muted">{copy.splitLabel}</p>
        <SplitHeading
          as="h3"
          lines={copy.splitLines}
          className="mt-3 text-[clamp(2rem,4vw,3.1rem)] font-semibold text-ink"
        />
      </div>

      <div className="mt-12 grid grid-cols-1 gap-10 border-t border-rule pt-8 min-[900px]:grid-cols-2">
        <Reveal variant="rise">
          <h3 className="text-[1.25rem] font-semibold text-ink">{copy.revealRiseHeading}</h3>
          <p className="rr-prose mt-2 text-muted">{copy.revealRiseBody}</p>
        </Reveal>

        <Reveal variant="draw">
          <h3 className="text-[1.25rem] font-semibold text-ink">{copy.revealDrawHeading}</h3>
          <p className="rr-prose mt-2 text-muted">{copy.revealDrawBody}</p>
          <svg
            viewBox="0 0 360 40"
            aria-hidden="true"
            className="mt-4 block h-10 w-full max-w-[360px]"
          >
            <path
              d="M4 26 H280 Q320 26 340 12"
              fill="none"
              stroke="var(--color-ink)"
              strokeWidth="2.4"
              strokeLinecap="round"
              pathLength={1}
              className="rr-draw-path"
            />
            <line x1="296" y1="8" x2="296" y2="34" stroke="var(--color-finish)" strokeWidth="3" />
          </svg>
        </Reveal>
      </div>

      <Reveal variant="settle" className="mt-12 border-t border-rule pt-8">
        <h3 className="text-[1.25rem] font-semibold text-ink">{copy.revealSettleHeading}</h3>
        <p className="rr-prose mt-2 text-muted">{copy.revealSettleBody}</p>
        <div className="mt-5 max-w-[540px]">
          <Course surfaces={['turf']} direction="left" size="full" />
        </div>
      </Reveal>

      <div className="mt-12 border-t border-rule pt-8">
        <h3 className="text-[1.25rem] font-semibold text-ink">{copy.staggerHeading}</h3>
        <Reveal
          as="ol"
          variant="rise"
          stagger
          className="mt-5 grid list-none grid-cols-1 gap-4 p-0 min-[640px]:grid-cols-2 min-[960px]:grid-cols-3"
        >
          {copy.staggerItems.map((item, idx) => (
            <li key={item} className="border-t border-field pt-3 text-ink">
              <span className="block text-sm text-muted tabular-nums">0{idx + 1}</span>
              <span className="mt-1 block font-medium">{item}</span>
            </li>
          ))}
        </Reveal>
      </div>

      <div className="mt-12 border-t border-rule pt-8">
        <h3 className="text-[1.25rem] font-semibold text-ink">{copy.countUpHeading}</h3>
        <dl className="mt-5 grid grid-cols-1 gap-6 min-[640px]:grid-cols-3">
          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{copy.statDistanceLabel}</dt>
            <dd className="mt-1 text-[2rem] font-semibold text-ink">
              <CountUp value={2400} locale={locale} suffix={copy.statDistanceSuffix} />
            </dd>
          </div>
          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{copy.statYearLabel}</dt>
            <dd className="mt-1 text-[2rem] font-semibold text-ink">
              <CountUp value={1933} locale={locale} format="year" suffix={copy.statYearSuffix} />
            </dd>
          </div>
          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{copy.statCrowdLabel}</dt>
            <dd className="mt-1 text-[2rem] font-semibold text-ink">
              <CountUp value={196517} locale={locale} suffix={copy.statCrowdSuffix} />
            </dd>
          </div>
        </dl>
      </div>

      <div className="mt-12 grid grid-cols-1 items-center gap-6 border-t border-rule pt-8 min-[900px]:grid-cols-[1fr_auto]">
        <div>
          <h3 className="text-[1.25rem] font-semibold text-ink">{copy.parallaxHeading}</h3>
          <p className="rr-prose mt-2 text-muted">{copy.parallaxBody}</p>
        </div>
        <Parallax offset={32} className="justify-self-start min-[900px]:justify-self-end">
          <div className="rounded-[6px] border border-rule bg-mist p-5">
            <Course surfaces={['dirt']} direction="right" size="mini" decorative />
            <p className="mt-2 text-sm text-muted">{copy.parallaxCaption}</p>
          </div>
        </Parallax>
      </div>

      <div id="sec-motion-scene" className="mt-14 border-t border-rule pt-6">
        <CourseScrollScene
          surfaces={['turf']}
          direction="left"
          courseLabel={copy.courseLabel}
          sceneLabel={copy.sceneLabel}
          heading={copy.sceneHeading}
          overviewNote={copy.sceneOverview}
          steps={sceneSteps}
          heightVh={240}
        />
      </div>
    </section>
  );
}
