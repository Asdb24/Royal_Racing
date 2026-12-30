import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { AdminStandPriceRow } from '@/modules/admin';
import { formatLabel, getWaitlistLabels } from './labels';

export interface AdminRaceDayWaitlistPanelProps {
  stands: readonly AdminStandPriceRow[];
  offerMinutes: number;
  locale: Locale;
}

export async function AdminRaceDayWaitlistPanel({
  stands,
  offerMinutes,
  locale,
}: AdminRaceDayWaitlistPanelProps) {
  const labels = getWaitlistLabels(locale);
  const tStands = await getTranslations({ locale, namespace: 'admin.stands' });

  return (
    <section
      aria-labelledby="admin-waitlist-heading"
      data-testid="admin-waitlist-panel"
      className="flex flex-col gap-4 border-t border-rule pt-8"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="admin-waitlist-heading" className="text-[1.4rem] font-semibold text-ink">
          {labels.admin.heading}
        </h2>
        <Link
          href="/admin/settings#setting-waitlist-offer-minutes"
          className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
        >
          {labels.admin.settingsLink}
        </Link>
      </div>
      <p className="rr-prose text-[max(16px,0.9rem)] text-muted">
        {formatLabel(labels.admin.offerWindowNote, { minutes: offerMinutes })}
      </p>

      {stands.length === 0 ? (
        <p className="text-base text-muted">{labels.admin.empty}</p>
      ) : (
        <ul className="list-none divide-y divide-rule border-y border-rule p-0">
          {stands.map((stand) => (
            <li
              key={stand.standId}
              className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-base"
            >
              <span className="font-medium text-ink">{tStands(stand.code)}</span>
              <span className="text-muted tabular-nums">
                {formatLabel(labels.admin.standCounts, {
                  waiting: stand.waitingCount,
                  offered: stand.offeredCount,
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
