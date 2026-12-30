import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { localizedPath } from '@/i18n/paths';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { buttonClasses } from '@/ui/button';
import { PageTransition } from '@/ui/page-transition';
import { Reveal } from '@/ui/motion';
import { ReturnTicketForm } from '@/ui/transfer/return-ticket-form';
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

export default async function ReturnTransferPage({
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
        localizedPath(locale, `/tickets/${encodeURIComponent(code)}/return`),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const loaded = await loadTicketForTransferPage(viewer.id, code);
  if (!loaded || loaded.ticket.isOriginalBuyer) notFound();
  const { ticket, nowIso } = loaded;
  const t = await getTranslations({ locale, namespace: 'transfer' });
  const raceTitle = locale === 'ja' ? (ticket.raceNameJa ?? ticket.raceNameEn) : ticket.raceNameEn;
  const venueTitle = locale === 'ja' ? (ticket.venueNameJa ?? ticket.venueNameEn) : ticket.venueNameEn;
  const blockedKey = ticket.canReturn
    ? null
    : ticket.status !== 'valid'
      ? 'TICKET_NOT_VALID'
      : ticket.raceDayStatus === 'cancelled' ||
          ticket.raceDayStatus === 'finished' ||
          ticket.firstRaceAt.getTime() <= Date.parse(nowIso)
        ? 'RACE_DAY_CLOSED'
        : 'ORIGINAL_BUYER_DELETED';

  return (
    <PageTransition>
      <div className="mx-auto w-[min(720px,100%-36px)] py-8 min-[900px]:py-12">
        <Reveal as="section" variant="rise" className="space-y-6 border-t-2 border-ink bg-surface p-6 min-[640px]:p-8">
          <header className="space-y-2 border-b border-rule pb-5">
            <h1 tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.25rem)] font-semibold text-ink">
              {t('returnPageHeading', { code: ticket.code })}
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
              <Link href="/tickets" className={buttonClasses('quiet')}>
                {t('sendPageBack')}
              </Link>
            </div>
          ) : (
            <ReturnTicketForm
              ticketCode={ticket.code}
              locale={locale}
              redirectTo="/tickets"
              cancelHref="/tickets"
            />
          )}
        </Reveal>
      </div>
    </PageTransition>
  );
}
