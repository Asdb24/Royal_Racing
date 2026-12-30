import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { getTransferExpiryHours } from '@/modules/booking';
import { buttonClasses } from '@/ui/button';
import { PageTransition } from '@/ui/page-transition';
import { Reveal } from '@/ui/motion';
import { SendTransferForm } from '@/ui/transfer/send-transfer-form';
import { TransferExpiryProvider } from '@/ui/transfer/transfer-expiry';
import { buildSignInRedirect } from '../../../(account)/_actions/next-target';
import { getCurrentViewer } from '../../../(account)/account-page-data';
import { loadTicketForTransferPage } from '../../ticket-page-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'transfer' });
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
  };
}

export default async function SendTransferPage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale: rawLocale, code } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const { viewer, hadCookie } = await getCurrentViewer();
  if (!viewer) {
    redirect(
      buildSignInRedirect(
        locale,
        localizedPath(locale, `/tickets/${encodeURIComponent(code)}/transfer`),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const [loaded, transferExpiryHours] = await Promise.all([
    loadTicketForTransferPage(viewer.id, code),
    getTransferExpiryHours(db()),
  ]);
  if (!loaded || !loaded.ticket.isOriginalBuyer) notFound();
  const { ticket, nowIso } = loaded;
  const t = await getTranslations({ locale, namespace: 'transfer' });
  const raceTitle = locale === 'ja' ? (ticket.raceNameJa ?? ticket.raceNameEn) : ticket.raceNameEn;
  const venueTitle = locale === 'ja' ? (ticket.venueNameJa ?? ticket.venueNameEn) : ticket.venueNameEn;
  const blockedKey = !viewer.emailVerified
    ? 'EMAIL_NOT_VERIFIED'
    : ticket.pendingTransfer !== null
      ? 'TRANSFER_PENDING'
      : ticket.status !== 'valid'
        ? 'TICKET_NOT_VALID'
        : ticket.raceDayStatus === 'cancelled' ||
            ticket.raceDayStatus === 'finished' ||
            ticket.firstRaceAt.getTime() <= Date.parse(nowIso)
          ? 'RACE_DAY_CLOSED'
          : null;

  return (
    <PageTransition>
      <div className="mx-auto w-[min(720px,100%-36px)] py-8 min-[900px]:py-12">
        <Reveal as="section" variant="rise" className="space-y-6 border-t-2 border-ink bg-surface p-6 min-[640px]:p-8">
          <header className="space-y-2 border-b border-rule pb-5">
            <h1 tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.25rem)] font-semibold text-ink">
              {t('sendPageHeading', { code: ticket.code })}
            </h1>
            <p className="text-base text-muted">
              {raceTitle} · {venueTitle} · {formatRaceDate(ticket.onDate, locale)}
            </p>
          </header>

          {blockedKey ? (
            <div className="space-y-4">
              <p className="max-w-[60ch] border-l-4 border-finish pl-4 text-base text-ink">
                {t(`error.${blockedKey}`)}
              </p>
              <div className="flex flex-wrap gap-3">
                {blockedKey === 'EMAIL_NOT_VERIFIED' ? (
                  <Link href="/verify" className={buttonClasses('primary')}>
                    {t('verifyEmailLink')}
                  </Link>
                ) : null}
                <Link href="/tickets" className={buttonClasses('quiet')}>
                  {t('sendPageBack')}
                </Link>
              </div>
            </div>
          ) : (
            <TransferExpiryProvider hours={transferExpiryHours}>
              <SendTransferForm
                ticketCode={ticket.code}
                locale={locale}
                viewerIsDemo={Boolean(viewer.isDemo)}
                orderCode={ticket.orderCode || undefined}
                redirectTo="/tickets"
                cancelHref="/tickets"
              />
            </TransferExpiryProvider>
          )}
        </Reveal>
      </div>
    </PageTransition>
  );
}
