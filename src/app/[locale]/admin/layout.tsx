import { hasLocale } from 'next-intl';
import { db } from '@/db/client';
import { isDemoMode } from '@/env';
import { routing } from '@/i18n/routing';
import { readDemoLastResetAt } from '@/modules/demo';
import { AdminNav } from '@/ui/admin/admin-nav';
import { DemoAdminBanner } from '@/ui/demo';
import { PageTransition } from '@/ui/page-transition';
import { isDemoAdminViewer, requireAdminPage } from './admin-page-data';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const [viewer, { locale: rawLocale }] = await Promise.all([requireAdminPage(), params]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const showDemoBanner = isDemoMode() && isDemoAdminViewer(viewer);
  const lastResetAt = showDemoBanner ? await readDemoLastResetAt(db()) : null;

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-8 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-12">
        {showDemoBanner ? <DemoAdminBanner locale={locale} lastResetAt={lastResetAt} /> : null}
        <AdminNav />
        <div className="mt-8">{children}</div>
      </div>
    </PageTransition>
  );
}
