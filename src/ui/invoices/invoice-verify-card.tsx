import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import type { InvoiceVerificationView } from '@/modules/invoicing';
import { buttonClasses } from '@/ui/button';

export interface InvoiceVerifyCardProps {
  record: InvoiceVerificationView;
  locale: Locale;
}

export function InvoiceVerifyCard({ record, locale }: InvoiceVerifyCardProps) {
  const t = useTranslations('invoices.verify');
  const issuedDate = formatShortDate(record.issuedAt.toISOString().slice(0, 10), locale);

  return (
    <section className="rounded-[8px] border-2 border-ink bg-surface p-6 min-[640px]:p-8">
      <span className="inline-flex items-center rounded-[4px] border border-ink bg-ink px-3 py-1 text-sm font-semibold text-paper">
        {t('verifiedBadge')}
      </span>

      <h1
        tabIndex={-1}
        className="mt-4 text-[clamp(1.75rem,3.5vw,2.35rem)] font-semibold text-ink"
      >
        {t('heading')}
      </h1>
      <p className="mt-2 max-w-[60ch] text-base text-muted">{t('intro')}</p>

      <dl className="mt-6 divide-y divide-rule border-y border-ink">
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3.5">
          <dt className="text-base text-muted">{t('fields.number')}</dt>
          <dd className="font-mono text-base font-semibold text-ink">
            {record.number}
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3.5">
          <dt className="text-base text-muted">{t('fields.type')}</dt>
          <dd className="text-base font-semibold text-ink">
            {t(`kind.${record.kind}`)}
          </dd>
        </div>
        {record.originalNumber ? (
          <div className="flex flex-wrap items-baseline justify-between gap-2 py-3.5">
            <dt className="text-base text-muted">{t('fields.originalNumber')}</dt>
            <dd className="font-mono text-base font-semibold text-ink">
              {record.originalNumber}
            </dd>
          </div>
        ) : null}
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3.5">
          <dt className="text-base text-muted">{t('fields.issuedAt')}</dt>
          <dd className="text-base font-medium text-ink">{issuedDate}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3.5">
          <dt className="text-base text-muted">{t('fields.total')}</dt>
          <dd className="text-[1.25rem] font-semibold tabular-nums text-ink">
            {formatMoney(record.totalMinor, record.currency, locale)}
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3.5">
          <dt className="text-base text-muted">{t('fields.status')}</dt>
          <dd className="text-base font-semibold text-ink">
            {t(`status.${record.status}`)}
          </dd>
        </div>
      </dl>

      <p className="mt-5 text-sm font-medium text-ink">{t('demoNotice')}</p>

      <div className="mt-6">
        <Link href="/" className={buttonClasses('quiet')}>
          {t('backHome')}
        </Link>
      </div>
    </section>
  );
}
