import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { routing } from '@/i18n/routing';
import { listAdminUsers } from '@/modules/admin';
import type { Role } from '@/modules/identity';
import { AdminFilterForm } from '@/ui/admin/admin-filter-form';
import { AdminPagination } from '@/ui/admin/admin-pagination';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { UsersList } from '@/ui/admin/users-list';
import { DemoReadOnlyNotice } from '@/ui/demo';
import {
  buildAdminMetadata,
  firstParam,
  isDemoAdminViewer,
  parsePageParam,
  requireAdminPage,
} from '../admin-page-data';

const VALID_ROLES = new Set<string>(['customer', 'gate', 'admin']);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/users', 'admin.users');
}

export default async function AdminUsersPage({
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
  const rawRole = firstParam(query.role).trim();
  const role = VALID_ROLES.has(rawRole) ? (rawRole as Role) : undefined;
  const page = parsePageParam(firstParam(query.page));

  const result = await listAdminUsers(db(), viewer, { q: q || undefined, role, page });
  if (!result.ok) {
    notFound();
  }

  const [t, tRoles] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.users' }),
    getTranslations({ locale, namespace: 'admin.roles' }),
  ]);
  const readOnly = isDemoAdminViewer(viewer);

  const filterParams = new URLSearchParams();
  if (q) filterParams.set('q', q);
  if (role) filterParams.set('role', role);
  if (page > 1) filterParams.set('page', String(page));
  const reloadHref = filterParams.size > 0
    ? `/admin/users?${filterParams.toString()}`
    : '/admin/users';

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          {t('heading')}
        </h1>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
        <p className="text-sm font-medium text-ink tabular-nums">
          {t('adminCountLabel', { count: result.value.adminCount })}
        </p>
      </header>

      {readOnly ? (
        <DemoReadOnlyNotice locale={locale} scope="users" />
      ) : (
        <ImpactNotice
          what={t('impactWhat')}
          who={t('impactWho')}
          orders={t('impactOrders')}
        />
      )}

      <AdminFilterForm
        action="/admin/users"
        submitLabel={t('filterButton')}
        hasActiveFilters={Boolean(q || role)}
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
            name: 'role',
            label: t('roleFilterLabel'),
            value: role,
            options: [
              { value: 'admin', label: tRoles('admin') },
              { value: 'gate', label: tRoles('gate') },
              { value: 'customer', label: tRoles('customer') },
            ],
          },
        ]}
      />

      <UsersList
        items={result.value.items}
        adminCount={result.value.adminCount}
        currentUserId={viewer.id}
        reloadHref={reloadHref}
        readOnly={readOnly}
      />

      <AdminPagination
        pathname="/admin/users"
        page={result.value.page}
        pages={result.value.pages}
        searchParams={query}
      />
    </div>
  );
}
