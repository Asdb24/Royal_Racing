import { eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { refunds } from '@/db/schema';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { getTransferExpiryHours } from '@/modules/booking';
import { PageTransition } from '@/ui/page-transition';
import { TicketsShell } from '@/ui/tickets/tickets-shell';
import { TransferExpiryProvider } from '@/ui/transfer/transfer-expiry';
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

  const [data, transferExpiryHours] = await Promise.all([
    loadTicketsPageData(viewer.id),
    getTransferExpiryHours(db()),
  ]);
  const [tTransfer, tResale] = await Promise.all([
    getTranslations({ locale, namespace: 'transfer' }),
    getTranslations({ locale, namespace: 'resale.sell' }),
  ]);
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
  const transferParam = firstParam(query.transfer);
  const transferTid = firstParam(query.tid);
  const initialTransferBanner =
    transferParam === 'sent'
      ? tTransfer('successSent')
      : transferParam === 'recalled'
        ? tTransfer('successRecalled')
        : transferParam === 'accepted'
          ? tTransfer('successAccepted')
          : transferParam === 'returned'
            ? tTransfer('successReturned')
            : undefined;
  const initialTransferKey = transferParam ? `${transferParam}:${transferTid ?? ''}` : undefined;
  const listedCode = firstParam(query.resale) === 'listed' ? firstParam(query.code) : null;
  const justListed = data.tickets.find((item) => item.code === listedCode && item.activeResaleStatus);
  const initialResaleBanner = justListed ? tResale('successListed', { code: justListed.code }) : undefined;
  const initialResaleKey = justListed ? `listed:${justListed.code}` : undefined;

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1120px,100%-36px)] py-8 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-12">
        <TransferExpiryProvider hours={transferExpiryHours}>
          <TicketsShell
            tickets={data.tickets}
            outgoingTransfers={data.outgoingTransfers}
            nowIso={data.nowIso}
            locale={locale}
            viewerIsDemo={viewer.isDemo}
            viewerEmailVerified={viewer.emailVerified}
            initialCancelled={initialCancelled}
            initialTransferBanner={initialTransferBanner ?? initialResaleBanner}
            initialTransferKey={initialTransferKey ?? initialResaleKey}
          />
        </TransferExpiryProvider>
      </div>
    </PageTransition>
  );
}
