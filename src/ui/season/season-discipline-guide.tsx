import { useTranslations } from 'next-intl';

export function SeasonDisciplineGuide() {
  const t = useTranslations('season');

  return (
    <div className="rounded-[6px] border border-rule bg-surface px-3 py-2.5 text-[0.92rem]">
      <p className="font-semibold text-ink">{t('disciplineGuide.heading')}</p>
      <dl className="mt-1.5 space-y-1.5 text-muted">
        <div>
          <dt className="inline font-semibold text-ink">{t('disciplines.gallop')}: </dt>
          <dd className="inline">{t('disciplineGuide.gallop')}</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-ink">{t('disciplines.harness')}: </dt>
          <dd className="inline">{t('disciplineGuide.harness')}</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-ink">{t('disciplines.banei')}: </dt>
          <dd className="inline">{t('disciplineGuide.banei')}</dd>
        </div>
      </dl>
    </div>
  );
}
