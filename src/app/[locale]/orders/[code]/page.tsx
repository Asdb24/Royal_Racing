import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { getTransferExpiryHours } from '@/modules/booking';
import { OrderStatusView } from '@/ui/orders/order-status-view';
import { PageTransition } from '@/ui/page-transition';
import { TransferExpiryProvider } from '@/ui/transfer/transfer-expiry';
import { buildSignInRedirect } from '../../(account)/_actions/next-target';
import { getCurrentViewer } from '../../(account)/account-page-data';
import { loadOrderPageData } from './order-page-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, code } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'orders' });
  return {
    title: t('metaTitle', { code }),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
  };
}

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale, code }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const { viewer, hadCookie } = await getCurrentViewer();
  if (!viewer) {
    redirect(
      buildSignInRedirect(
        locale,
        localizedPath(locale, `/orders/${code}`),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const data = await loadOrderPageData(viewer.id, code);
  if (!data) {
    notFound();
  }

  const returning = query.returning === '1';
  const fromDeclined = query.from === 'declined';
  const transferParam = typeof query.transfer === 'string' ? query.transfer : null;
  const transferTid = typeof query.tid === 'string' ? query.tid : '';
  const [tTransfer, transferExpiryHours] = await Promise.all([
    getTranslations({ locale, namespace: 'transfer' }),
    getTransferExpiryHours(db()),
  ]);
  const initialTransferBanner =
    transferParam === 'sent'
      ? tTransfer('successSent')
      : transferParam === 'recalled'
        ? tTransfer('successRecalled')
        : undefined;
  const initialTransferKey = transferParam ? `${transferParam}:${transferTid}` : undefined;

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1040px,100%-36px)] py-8 min-[900px]:w-[min(1040px,100%-48px)] min-[900px]:py-12">
        <TransferExpiryProvider hours={transferExpiryHours}>
          <OrderStatusView
            data={data}
            locale={locale}
            returning={returning}
            fromDeclined={fromDeclined}
            viewerIsDemo={viewer.isDemo}
            viewerEmailVerified={viewer.emailVerified}
            initialTransferBanner={initialTransferBanner}
            initialTransferKey={initialTransferKey}
          />
        </TransferExpiryProvider>
      </div>
    </PageTransition>
  );
}
