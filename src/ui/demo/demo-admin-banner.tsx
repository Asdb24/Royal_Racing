import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/routing';
import { formatOperationalDateTime } from '@/ui/admin/format-operational-time';

export async function DemoAdminBanner({
  locale,
  lastResetAt,
}: {
  locale: Locale;
  lastResetAt: Date | null;
}) {
  const t = await getTranslations({ locale, namespace: 'admin.demoBanner' });
  const resetText = lastResetAt
    ? t('lastReset', { time: formatOperationalDateTime(lastResetAt, locale) })
    : t('neverReset');

  return (
    <div
      role="region"
      aria-label={t('aria')}
      className="mb-6 rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink"
    >
      <p className="font-semibold text-ink">{t('title')}</p>
      <p className="mt-1 text-muted">
        {t('body')} {resetText}
      </p>
    </div>
  );
}
