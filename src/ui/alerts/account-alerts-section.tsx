import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import type { Locale } from '@/i18n/routing';
import { listUserRaceAlerts } from '@/modules/alerts';
import { AccountAlertList } from './account-alert-list';

export async function AccountAlertsSection({
  userId,
  emailVerified,
  locale,
}: {
  userId: string;
  emailVerified: boolean;
  locale: Locale;
}) {
  const [t, alerts] = await Promise.all([
    getTranslations({ locale, namespace: 'alerts' }),
    listUserRaceAlerts(db(), userId),
  ]);

  return (
    <section
      id="alerts"
      tabIndex={-1}
      aria-labelledby="alerts-heading"
      className="border-t border-rule pt-8"
    >
      <h2 id="alerts-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('heading')}
      </h2>
      <p className="mt-2 max-w-[65ch] text-base text-muted">{t('accountSectionIntro')}</p>

      <AccountAlertList alerts={alerts} emailVerified={emailVerified} locale={locale} />
    </section>
  );
}
