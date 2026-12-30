import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { standNameKey } from '@/lib/stand-names';
import { buttonClasses } from '@/ui/button';
import { Reveal } from '@/ui/motion';
import { PageTransition } from '@/ui/page-transition';
import { ProperName } from '@/ui/proper-name';
import { SellerSellForm } from '@/ui/resale/seller-sell-form';
import { getResaleBlockReason } from '@/ui/resale/seller-ticket-eligibility';
import { formatTransferDateTime } from '@/ui/transfer/format-transfer-time';
import { buildSignInRedirect } from '../../../(account)/_actions/next-target';
import { getCurrentViewer } from '../../../(account)/account-page-data';
import { loadTicketForSellPage } from '../../ticket-page-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'resale.sell' });
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
  };
}

export default async function SellTicketPage({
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
        localizedPath(locale, `/tickets/${encodeURIComponent(code)}/sell`),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const loaded = await loadTicketForSellPage(viewer.id, code);
  if (!loaded || !loaded.ticket.isOriginalBuyer) notFound();
  const { ticket, nowIso } = loaded;
  const [t, tTickets, tCourse] = await Promise.all([
    getTranslations({ locale, namespace: 'resale.sell' }),
    getTranslations({ locale, namespace: 'tickets' }),
    getTranslations({ locale, namespace: 'common.course' }),
  ]);

  const standName = tCourse(standNameKey(ticket.standCode, ticket.venueDirection));
  const seatText =
    ticket.standKind === 'reserved' && ticket.seatLabel ? ticket.seatLabel : tTickets('generalAdmission');
  const salesCloseMinutes = ticket.salesCloseMinutes ?? 60;
  const salesCloseAt =
    ticket.salesCloseAt ?? new Date(ticket.firstRaceAt.getTime() - salesCloseMinutes * 60_000);
  const closeTimeLabel = formatTransferDateTime(salesCloseAt, ticket.venueTimezone, locale);
  const blockReason = getResaleBlockReason({
    isOriginalBuyer: ticket.isOriginalBuyer,
    isCancelled: ticket.status === 'cancelled' || ticket.raceDayStatus === 'cancelled',
    status: ticket.status,
    packageId: ticket.packageId,
    hasPendingTransfer: ticket.pendingTransfer !== null,
    activeResaleStatus: ticket.activeResaleStatus,
    blocksLastTicketWithAddOns: ticket.blocksLastTicketWithAddOns,
    raceDayStatus: ticket.raceDayStatus,
    salesCloseAt,
    firstRaceAt: ticket.firstRaceAt,
    nowMs: Date.parse(nowIso),
    viewerEmailVerified: viewer.emailVerified,
  });
  const paidText = formatMoney(ticket.priceMinor, ticket.currency, locale);

  return (
    <PageTransition>
      <div className="mx-auto w-[min(760px,100%-36px)] py-8 min-[900px]:py-12">
        <div className="mb-4">
          <Link
            href="/tickets"
            className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
          >
            {t('backToTickets')}
          </Link>
        </div>

        <Reveal as="section" variant="rise" className="space-y-6 border-t-2 border-ink bg-surface p-6 min-[640px]:p-8">
          <header className="space-y-2 border-b border-rule pb-5">
            <h1 tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.25rem)] font-semibold text-ink">
              {t('heading', { code: ticket.code })}
            </h1>
            <p className="text-base text-muted">
              <ProperName nameEn={ticket.raceNameEn} nameJa={ticket.raceNameJa} locale={locale} />
              {' · '}
              <ProperName nameEn={ticket.venueNameEn} nameJa={ticket.venueNameJa} locale={locale} />
              {' · '}
              {formatRaceDate(ticket.onDate, locale)}
            </p>
          </header>

          <section aria-labelledby="sell-ticket-summary" className="space-y-3 border-b border-rule pb-5">
            <h2 id="sell-ticket-summary" className="text-[1.15rem] font-semibold text-ink">
              {t('ticketSummaryHeading')}
            </h2>
            <dl className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 min-[640px]:grid-cols-4">
              <div>
                <dt className="text-sm text-muted">{tTickets('standLabel')}</dt>
                <dd className="text-base font-semibold text-ink">{standName}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{tTickets('seatLabel')}</dt>
                <dd className="text-base font-semibold tabular-nums text-ink">{seatText}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{t('pricePaidLabel')}</dt>
                <dd className="text-base font-semibold tabular-nums text-ink">{paidText}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">{t('highestAllowedLabel')}</dt>
                <dd className="text-base font-semibold tabular-nums text-ink">{paidText}</dd>
              </div>
            </dl>
          </section>

          {blockReason ? (
            <div className="space-y-4">
              <p className="max-w-[60ch] border-l-4 border-finish pl-4 text-base text-ink">
                {t(`ineligible.${blockReason}`, { minutes: salesCloseMinutes })}
              </p>
              <div className="flex flex-col gap-3 min-[640px]:flex-row">
                {blockReason === 'emailNotVerified' ? (
                  <Link href="/verify" className={buttonClasses('primary')}>
                    {t('verifyEmailLink')}
                  </Link>
                ) : null}
                <Link href="/tickets" className={buttonClasses('quiet')}>
                  {t('backToTickets')}
                </Link>
              </div>
            </div>
          ) : (
            <SellerSellForm
              ticketCode={ticket.code}
              currency={ticket.currency}
              originalPriceMinor={ticket.priceMinor}
              closeTimeLabel={closeTimeLabel}
              salesCloseMinutes={salesCloseMinutes}
              locale={locale}
              viewerIsDemo={Boolean(viewer.isDemo)}
            />
          )}
        </Reveal>
      </div>
    </PageTransition>
  );
}
