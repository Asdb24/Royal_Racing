import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { PageTransition } from '@/ui/page-transition';
import { TicketsShell } from '@/ui/tickets/tickets-shell';
import { buildSignInRedirect } from '../(account)/_actions/next-target';
import { getCurrentViewer } from '../(account)/account-page-data';
import { loadTicketsPageData } from './ticket-page-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'tickets' });
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
  };
}

export default async function TicketsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const { viewer, hadCookie } = await getCurrentViewer();
  if (!viewer) {
    redirect(
      buildSignInRedirect(
        locale,
        localizedPath(locale, '/tickets'),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const data = await loadTicketsPageData(viewer.id);

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1120px,100%-36px)] py-8 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-12">
        <TicketsShell
          tickets={data.tickets}
          nowIso={data.nowIso}
          locale={locale}
        />
      </div>
    </PageTransition>
  );
}
