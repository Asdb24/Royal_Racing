import { useTranslations } from 'next-intl';

export interface ImpactNoticeProps {
  what: string;
  who: string;
  orders: string;
}

export function ImpactNotice({ what, who, orders }: ImpactNoticeProps) {
  const t = useTranslations('admin.shared');

  return (
    <aside
      aria-label={t('impactHeading')}
      className="border-y border-rule bg-mist px-5 py-4 text-ink"
    >
      <dl className="grid grid-cols-1 gap-3 text-base min-[900px]:grid-cols-3 min-[900px]:gap-6">
        <div className="min-w-0">
          <dt className="font-semibold text-ink">{t('impactWhatLabel')}</dt>
          <dd className="mt-0.5 text-[0.9rem] text-muted">{what}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-semibold text-ink">{t('impactWhoLabel')}</dt>
          <dd className="mt-0.5 text-[0.9rem] text-muted">{who}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-semibold text-ink">{t('impactOrdersLabel')}</dt>
          <dd className="mt-0.5 text-[0.9rem] text-muted">{orders}</dd>
        </div>
      </dl>
    </aside>
  );
}
