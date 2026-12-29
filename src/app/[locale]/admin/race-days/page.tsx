import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { routing } from '@/i18n/routing';
import { listAdminRaceDays, type Country, type RaceDayStatus } from '@/modules/admin';
import { AdminFilterForm } from '@/ui/admin/admin-filter-form';
import { AdminPagination } from '@/ui/admin/admin-pagination';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { RaceDaysList } from '@/ui/admin/race-days-list';
import {
  buildAdminMetadata,
  firstParam,
  parsePageParam,
  requireAdminPage,
} from '../admin-page-data';

const VALID_STATUSES = new Set<string>(['draft', 'on_sale', 'closed', 'finished', 'cancelled']);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/race-days', 'admin.raceDays');
}

export default async function AdminRaceDaysPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();

  const q = firstParam(query.q).trim();
  const rawCountry = firstParam(query.country).trim();
  const country: Country | undefined =
    rawCountry === 'US' || rawCountry === 'JP' ? rawCountry : undefined;
  const rawStatus = firstParam(query.status).trim();
  const status = VALID_STATUSES.has(rawStatus) ? (rawStatus as RaceDayStatus) : undefined;
  const rawMonth = Number.parseInt(firstParam(query.month), 10);
  const month = Number.isInteger(rawMonth) && rawMonth >= 1 && rawMonth <= 12 ? rawMonth : undefined;
  const page = parsePageParam(firstParam(query.page));

  const result = await listAdminRaceDays(db(), viewer, {
    q: q || undefined,
    country,
    status,
    month,
    page,
  });
  if (!result.ok) {
    notFound();
  }

  const [t, tStatus] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.raceDays' }),
    getTranslations({ locale, namespace: 'admin.status' }),
  ]);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          {t('heading')}
        </h1>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
        <p className="text-[0.9rem] font-medium text-ink tabular-nums">
          {t('totalCount', { count: result.value.total })}
        </p>
      </header>

      <ImpactNotice
        what={t('impactWhat')}
        who={t('impactWho')}
        orders={t('impactOrders')}
      />

      <AdminFilterForm
        action="/admin/race-days"
        submitLabel={t('filterButton')}
        hasActiveFilters={Boolean(q || country || status || month)}
        fields={[
          {
            kind: 'search',
            name: 'q',
            label: t('searchLabel'),
            value: q,
            placeholder: t('searchPlaceholder'),
          },
          {
            kind: 'select',
            name: 'country',
            label: t('countryLabel'),
            value: country,
            options: [
              { value: 'US', label: t('countryUs') },
              { value: 'JP', label: t('countryJp') },
            ],
          },
          {
            kind: 'select',
            name: 'status',
            label: t('statusLabel'),
            value: status,
            options: (['draft', 'on_sale', 'closed', 'finished', 'cancelled'] as const).map(
              (s) => ({ value: s, label: tStatus(s) }),
            ),
          },
          {
            kind: 'select',
            name: 'month',
            label: t('monthLabel'),
            value: month ? String(month) : undefined,
            options: Array.from({ length: 12 }, (_, idx) => {
              const monthNum = idx + 1;
              const label =
                locale === 'en'
                  ? new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(
                      new Date(Date.UTC(2027, idx, 1)),
                    )
                  : t('monthOption', { month: monthNum });
              return { value: String(monthNum), label };
            }),
          },
        ]}
      />

      <RaceDaysList items={result.value.items} />

      <AdminPagination
        pathname="/admin/race-days"
        page={result.value.page}
        pages={result.value.pages}
        searchParams={query}
      />
    </div>
  );
}
