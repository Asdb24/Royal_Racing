import { useTranslations } from 'next-intl';
import type { ResaleDetailViewData } from '@/app/[locale]/resale/[id]/resale-detail-data';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { standNameKey } from '@/lib/stand-names';
import { Reveal } from '@/ui/motion';
import { ProperName } from '@/ui/proper-name';
import { formatLocalAndViewerTime, formatRefundWindow } from './market-format';

function statusBadgeKey(status: ResaleDetailViewData['status']): string {
  switch (status) {
    case 'held':
      return 'held';
    case 'sold':
      return 'sold';
    case 'expired':
      return 'expired';
    case 'withdrawn':
      return 'withdrawn';
    case 'cancelled_by_system':
      return 'cancelledBySystem';
    default:
      return 'listed';
  }
}

export function MarketDetail({
  data,
  locale,
}: {
  data: ResaleDetailViewData;
  locale: Locale;
}) {
  const t = useTranslations('resale.market.detail');
  const tBadge = useTranslations('resale.badge');
  const tCourse = useTranslations('common.course');
  const standLabel = tCourse(standNameKey(data.standCode, data.venueDirection));
  const seatText = data.seatLabel ?? t('generalAdmission');
  const askText = formatMoney(data.askPriceMinor, data.currency, locale);
  const originalText = formatMoney(data.originalPriceMinor, data.currency, locale);
  const hasDiscount = data.askPriceMinor < data.originalPriceMinor;
  const start = formatLocalAndViewerTime(data.firstRaceAtIso, data.venueTimezone, locale);
  const close = formatLocalAndViewerTime(data.salesCloseAtIso, data.venueTimezone, locale);
  const fullWindow = formatRefundWindow(
    data.refundPolicy.fullBeforeHours,
    (days) => t('refundDays', { days }),
    (hours) => t('refundHours', { hours }),
  );
  const partialWindow = formatRefundWindow(
    data.refundPolicy.partialBeforeHours,
    (days) => t('refundDays', { days }),
    (hours) => t('refundHours', { hours }),
  );
  const partialPercent = Math.round(data.refundPolicy.partialBps / 100);
  const badgeKey = statusBadgeKey(data.status);

  return (
    <div className="space-y-8">
      <section aria-labelledby="resale-ticket-heading" className="border-t-[4px] border-ink pt-5">
        <h2 id="resale-ticket-heading" className="text-[1.35rem] font-semibold text-ink">
          {t('ticketHeading')}
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-x-8 gap-y-4 border-b border-rule pb-6 min-[640px]:grid-cols-2">
          <div>
            <dt className="text-[max(16px,0.9rem)] text-muted">{t('raceDayLabel')}</dt>
            <dd className="mt-0.5 text-base font-semibold text-ink">
              {formatRaceDate(data.onDate, locale)} · {start.local} {start.tz}
            </dd>
            {start.viewer ? (
              <dd className="mt-0.5 text-[max(16px,0.9rem)] text-muted">{start.viewer}</dd>
            ) : null}
          </div>
          <div>
            <dt className="text-[max(16px,0.9rem)] text-muted">{t('venueLabel')}</dt>
            <dd className="mt-0.5 text-base font-semibold text-ink">
              <ProperName nameEn={data.venueNameEn} nameJa={data.venueNameJa} locale={locale} />
            </dd>
          </div>
          <div>
            <dt className="text-[max(16px,0.9rem)] text-muted">{t('standLabel')}</dt>
            <dd className="mt-0.5 text-base font-semibold text-ink">{standLabel}</dd>
          </div>
          <div>
            <dt className="text-[max(16px,0.9rem)] text-muted">{t('seatLabel')}</dt>
            <dd className="mt-0.5 text-base font-semibold text-ink">{seatText}</dd>
          </div>
          <div>
            <dt className="text-[max(16px,0.9rem)] text-muted">{t('priceLabel')}</dt>
            <dd className="mt-0.5 text-[1.45rem] font-semibold tabular-nums text-ink">{askText}</dd>
          </div>
          {hasDiscount ? (
            <div>
              <dt className="text-[max(16px,0.9rem)] text-muted">{t('originalPriceLabel')}</dt>
              <dd className="mt-0.5 text-base tabular-nums text-muted line-through">{originalText}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-[max(16px,0.9rem)] text-muted">{t('salesCloseLabel')}</dt>
            <dd className="mt-0.5 text-base font-medium text-ink">
              {close.local} {close.tz}
              {close.viewer ? ` (${close.viewer})` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-[max(16px,0.9rem)] text-muted">{t('statusLabel')}</dt>
            <dd className="mt-1">
              <span
                className="inline-flex min-h-[28px] items-center rounded-[4px] border px-2.5 py-0.5 text-[max(16px,0.9rem)] font-medium border-ink text-ink"
              >
                {tBadge(badgeKey as 'listed' | 'held' | 'sold' | 'withdrawn' | 'expired' | 'cancelledBySystem')}
              </span>
            </dd>
          </div>
        </dl>
      </section>

      <Reveal as="section" variant="rise" aria-labelledby="resale-how-heading" className="space-y-3">
        <h2 id="resale-how-heading" className="text-[1.3rem] font-semibold text-ink">
          {t('howItWorksHeading')}
        </h2>
        <ol className="list-decimal space-y-2 pl-6 text-base text-ink">
          <li>{t('step1', { minutes: data.holdMinutes, button: t('holdButton') })}</li>
          <li>{t('step2')}</li>
          <li>{t('step3')}</li>
        </ol>
      </Reveal>

      <section aria-labelledby="resale-refund-heading" className="space-y-3 border-t border-rule pt-6">
        <h2 id="resale-refund-heading" className="text-[1.3rem] font-semibold text-ink">
          {t('refundHeading')}
        </h2>
        <ul className="list-disc space-y-2 pl-6 text-base text-ink">
          <li>
            {t('refundRuleCancel', {
              price: askText,
              full: fullWindow,
              partial: partialWindow,
              percent: partialPercent,
            })}
          </li>
          <li>{t('refundRuleRaceDayCancelled', { price: askText })}</li>
          <li>{t('refundRuleLate')}</li>
        </ul>
      </section>
    </div>
  );
}
