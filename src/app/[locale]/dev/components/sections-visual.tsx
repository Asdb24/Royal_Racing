import type { Locale } from '@/i18n/routing';
import { formatRaceDate, formatStart } from '@/lib/dates';
import { formatDistance } from '@/lib/distance';
import { formatMoney } from '@/lib/money';
import { formatNumber } from '@/lib/numbers';
import { Course } from '@/ui/course';
import { GradeTag } from '@/ui/grade-tag';
import { ProperName } from '@/ui/proper-name';
import { Silk } from '@/ui/silk';
import { TentativeTag } from '@/ui/tentative-tag';
import type { ShowcaseCopy } from './showcase-copy';

function FormattersSection({
  locale,
  copy,
}: {
  locale: Locale;
  copy: ShowcaseCopy;
}) {
  const tokyoStart = formatStart(new Date('2027-05-30T06:40:00Z'), 'Asia/Tokyo', locale);
  const derbyStart = formatStart(new Date('2027-05-01T22:57:00Z'), 'America/Kentucky/Louisville', locale);

  return (
    <section aria-labelledby="sec-formatters" className="mt-12 border-t border-rule pt-8">
      <h2 id="sec-formatters" className="text-[1.6rem] font-semibold text-ink">
        {copy.formattersHeading}
      </h2>
      <dl className="mt-5 grid grid-cols-1 gap-4 min-[640px]:grid-cols-2 min-[1024px]:grid-cols-4">
        <div className="border-t border-rule pt-3">
          <dt className="text-sm text-muted">{copy.fmtDate}</dt>
          <dd className="mt-1 font-medium text-ink tabular-nums">{formatRaceDate('2027-05-30', locale)}</dd>
        </div>
        <div className="border-t border-rule pt-3">
          <dt className="text-sm text-muted">{copy.fmtTokyoToViewer}</dt>
          <dd className="mt-1 font-medium text-ink tabular-nums">
            {tokyoStart.local}{tokyoStart.viewer ? ` / ${tokyoStart.viewer}` : ''}
          </dd>
        </div>
        <div className="border-t border-rule pt-3">
          <dt className="text-sm text-muted">{copy.fmtLouisvilleToViewer}</dt>
          <dd className="mt-1 font-medium text-ink tabular-nums">
            {derbyStart.local}{derbyStart.viewer ? ` / ${derbyStart.viewer}` : ''}
          </dd>
        </div>
        <div className="border-t border-rule pt-3">
          <dt className="text-sm text-muted">{copy.fmtDistanceUs}</dt>
          <dd className="mt-1 font-medium text-ink tabular-nums">{formatDistance(2012, locale, { country: 'US' })}</dd>
        </div>
        <div className="border-t border-rule pt-3">
          <dt className="text-sm text-muted">{copy.fmtDistanceJp}</dt>
          <dd className="mt-1 font-medium text-ink tabular-nums">{formatDistance(2400, locale, { country: 'JP' })}</dd>
        </div>
        <div className="border-t border-rule pt-3">
          <dt className="text-sm text-muted">{copy.fmtMoneyUsd}</dt>
          <dd className="mt-1 font-medium text-ink tabular-nums">
            {formatMoney(12000, 'USD', locale)} / {formatMoney(12050, 'USD', locale)}
          </dd>
        </div>
        <div className="border-t border-rule pt-3">
          <dt className="text-sm text-muted">{copy.fmtMoneyJpy}</dt>
          <dd className="mt-1 font-medium text-ink tabular-nums">{formatMoney(12000, 'JPY', locale)}</dd>
        </div>
        <div className="border-t border-rule pt-3">
          <dt className="text-sm text-muted">{copy.fmtNumber}</dt>
          <dd className="mt-1 font-medium text-ink tabular-nums">{formatNumber(196517, locale)}</dd>
        </div>
      </dl>
    </section>
  );
}

export function VisualSections({
  locale,
  copy,
}: {
  locale: Locale;
  copy: ShowcaseCopy;
}) {
  return (
    <>
      <section aria-labelledby="sec-silk" className="mt-12 border-t border-rule pt-8">
        <h2 id="sec-silk" className="text-[1.6rem] font-semibold text-ink">
          {copy.silkHeading}
        </h2>
        <p className="rr-prose mt-2 text-muted">{copy.silkPaleNote}</p>
        <div className="mt-6 flex flex-wrap items-end gap-8">
          <Silk pattern="chevron" colorA="#1B4332" colorB="#F4D35E" size="sm" caption="chevron (sm)" />
          <Silk pattern="hoop" colorA="#0F4C5C" colorB="#FB8B24" size="md" caption="hoop (md)" />
          <Silk pattern="diamond" colorA="#780000" colorB="#FDF0D5" size="lg" caption="diamond (lg)" />
          <Silk pattern="spot" colorA="#FFFFFF" colorB="#E5E7EB" size="lg" caption="spot (white/pale)" />
          <Silk pattern="hoop" colorA="#FAFAF7" colorB="#FFFFFF" size="md" horseName="Sample Pale" caption="paper-on-paper" />
        </div>
      </section>

      <section aria-labelledby="sec-course" className="mt-12 border-t border-rule pt-8">
        <h2 id="sec-course" className="text-[1.6rem] font-semibold text-ink">
          {copy.courseHeading}
        </h2>

        <div className="mt-6 space-y-10">
          <div>
            <h3 className="mb-3 text-[1.15rem] font-semibold text-ink">{copy.courseOvalLeft}</h3>
            <Course
              surfaces={['dirt']}
              direction="left"
              size="full"
              className="max-w-[760px]"
              stands={[
                { code: 'bend', href: '#sec-course', detail: copy.standDetailBend, priceText: formatMoney(4500, 'USD', locale) },
                { code: 'main', href: '#sec-course', detail: copy.standDetailMain, priceText: formatMoney(12000, 'USD', locale) },
                { code: 'finish', href: '#sec-course', detail: copy.standDetailFinish, priceText: formatMoney(28000, 'USD', locale) },
                { code: 'standing', href: '#sec-course', detail: copy.standDetailStanding, priceText: formatMoney(2500, 'USD', locale) },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 gap-8 min-[900px]:grid-cols-2">
            <div>
              <h3 className="mb-3 text-[1.15rem] font-semibold text-ink">{copy.courseOvalRight}</h3>
              <Course surfaces={['turf']} direction="right" size="card" />
            </div>
            <div>
              <h3 className="mb-3 text-[1.15rem] font-semibold text-ink">{copy.courseDual}</h3>
              <Course surfaces={['turf', 'dirt', 'jump']} direction="right" size="card" />
            </div>
          </div>

          <div>
            <h3 className="mb-3 text-[1.15rem] font-semibold text-ink">{copy.courseStraight}</h3>
            <Course surfaces={['dirt']} direction="straight" size="full" className="max-w-[640px]" />
          </div>

          <div>
            <h3 className="mb-3 text-[1.15rem] font-semibold text-ink">{copy.courseMini}</h3>
            <div className="flex flex-wrap items-center gap-6">
              <Course surfaces={['dirt']} direction="left" size="mini" />
              <Course surfaces={['turf']} direction="right" size="mini" />
              <Course surfaces={['dirt', 'turf']} direction="left" size="mini" />
              <Course surfaces={['dirt']} direction="straight" size="mini" />
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="sec-tags" className="mt-12 border-t border-rule pt-8">
        <h2 id="sec-tags" className="text-[1.6rem] font-semibold text-ink">
          {copy.tagsHeading}
        </h2>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <GradeTag grade="G1" />
          <GradeTag grade="G2" />
          <GradeTag grade="G3" />
          <GradeTag grade="L" />
          <GradeTag grade="G1" obstacle />
          <GradeTag grade="G2" obstacle />
          <GradeTag grade="L" pendingGrade="G3" />
          <TentativeTag kind="date" />
          <TentativeTag kind="time" />
        </div>
      </section>

      <section aria-labelledby="sec-proper" className="mt-12 border-t border-rule pt-8">
        <h2 id="sec-proper" className="text-[1.6rem] font-semibold text-ink">
          {copy.properNameHeading}
        </h2>
        <dl className="mt-5 grid grid-cols-1 gap-4 min-[768px]:grid-cols-3">
          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{copy.properInline}</dt>
            <dd className="mt-1 text-[1.15rem] font-semibold text-ink">
              <ProperName nameEn="Tokyo Yushun" nameJa="日本ダービー" layout="inline" />
            </dd>
          </div>
          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{copy.properStacked}</dt>
            <dd className="mt-1 text-[1.15rem] font-semibold text-ink">
              <ProperName nameEn="Arima Kinen" nameJa="有馬記念" layout="stacked" />
            </dd>
          </div>
          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{copy.properNoJa}</dt>
            <dd className="mt-1 text-[1.15rem] font-semibold text-ink">
              <ProperName nameEn="Deterministic" nameJa={null} layout="inline" />
            </dd>
          </div>
        </dl>
      </section>

      <FormattersSection locale={locale} copy={copy} />
    </>
  );
}
