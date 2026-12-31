import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/routing';

export type DemoReadOnlyScope = 'catalog' | 'import' | 'users' | 'order' | 'cancelRaceDay' | 'resale' | 'settings';

export async function DemoReadOnlyNotice({
  locale,
  scope,
  id,
}: {
  locale: Locale;
  scope: DemoReadOnlyScope;
  id?: string;
}) {
  const t = await getTranslations({ locale, namespace: 'admin.demoReadOnly' });
  const headingId = id ?? `demo-read-only-${scope}`;

  return (
    <div
      role="region"
      aria-labelledby={headingId}
      className="rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink"
    >
      <p id={headingId} className="font-semibold text-ink">
        {t('title')}
      </p>
      <p className="mt-1 text-base text-muted">{t(`scopes.${scope}`)}</p>
    </div>
  );
}
