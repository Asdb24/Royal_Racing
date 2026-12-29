import { eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { refunds } from '@/db/schema';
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

function firstParam(val: string | string[] | undefined): string | null {
  if (typeof val === 'string') return val;
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  return null;
}

export default async function TicketsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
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
  const cancelledCode = firstParam(query.cancelled);
  const cancelledMatch = cancelledCode
    ? data.tickets.find((item) => item.code === cancelledCode && item.status === 'cancelled')
    : undefined;
  let initialCancelled: { code: string; refundMinor: number } | undefined;
  if (cancelledMatch) {
    const [refundRow] = await db()
      .select({ amountMinor: refunds.amountMinor })
      .from(refunds)
      .where(eq(refunds.key, `ticket_cancel:${cancelledMatch.id}`));
    initialCancelled = {
      code: cancelledMatch.code,
      refundMinor: refundRow?.amountMinor ?? 0,
    };
  }

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1120px,100%-36px)] py-8 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-12">
        <TicketsShell
          tickets={data.tickets}
          nowIso={data.nowIso}
          locale={locale}
          initialCancelled={initialCancelled}
        />
      </div>
    </PageTransition>
  );
}
