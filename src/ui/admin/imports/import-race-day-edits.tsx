import { useTranslations } from 'next-intl';
import type { ImportPreviewResult } from '@/modules/admin';

const MAX_LISTED = 20;

function RaceDayList({ id, heading, intro, slugs }: { id: string; heading: string; intro: string; slugs: readonly string[] }) {
  const t = useTranslations('admin.import');
  return (
    <section aria-labelledby={id} className="rounded-[6px] border border-field bg-surface p-5 text-base text-ink">
      <h3 id={id} className="text-[1.15rem] font-semibold">{heading}</h3>
      <p className="rr-prose mt-2">{intro}</p>
      <ul className="mt-3 list-disc space-y-1 pl-6 text-muted">
        {slugs.slice(0, MAX_LISTED).map((slug) => <li key={slug} className="break-words" dir="auto">{slug}</li>)}
      </ul>
      {slugs.length > MAX_LISTED ? (
        <p className="mt-2 font-medium text-muted">{t('moreRaceDaysCount', { count: slugs.length - MAX_LISTED })}</p>
      ) : null}
    </section>
  );
}

/** Tells the admin what a season file does to race days whose schedule somebody set by hand. */
export function ImportRaceDayEdits({ preview }: { preview: Pick<ImportPreviewResult, 'summary' | 'overwriteAdminEdits'> }) {
  const t = useTranslations('admin.import');
  const kept = preview.summary.keptRaceDays ?? [];
  const lost = preview.summary.lostRaceDays ?? [];
  return (
    <>
      {lost.length > 0 ? (
        <RaceDayList id="import-lost-days-heading" heading={t('lostRaceDaysHeading', { count: lost.length })} intro={t('lostRaceDaysIntro')} slugs={lost} />
      ) : null}
      {kept.length > 0 ? (
        <RaceDayList id="import-kept-days-heading" heading={t('keptRaceDaysHeading', { count: kept.length })} intro={preview.overwriteAdminEdits ? t('keptOverRaceDaysIntro') : t('keptRaceDaysIntro')} slugs={kept} />
      ) : null}
    </>
  );
}
