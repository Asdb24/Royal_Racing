import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { buildPageMetadata } from '@/i18n/metadata';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { Reveal } from '@/ui/motion';
import {
  getWaitlistLabels,
  isOfferActionable,
  WaitlistPageClient,
} from '@/ui/waitlist';
import { buildSignInRedirect } from '../../_actions/next-target';
import { firstParam, getCurrentViewer } from '../../account-page-data';
import { loadUserWaitlistDetails } from './waitlist-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const labels = getWaitlistLabels(locale);
  return {
    ...buildPageMetadata({
      locale,
      pathname: '/account/waitlist',
      title: labels.account.metaTitle,
      description: labels.account.metaDescription,
    }),
    robots: { index: false, follow: false },
    referrer: 'same-origin',
  };
}

export default async function AccountWaitlistPage({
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
        localizedPath(locale, '/account/waitlist'),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const labels = getWaitlistLabels(locale);
  const data = await loadUserWaitlistDetails(db(), viewer.id, locale);
  const nowMs = Date.parse(data.serverTimeIso);
  const requestedEntryRaw = firstParam(query.entry);
  const requestedEntryId = /^\d+$/.test(requestedEntryRaw) ? Number.parseInt(requestedEntryRaw, 10) : null;
  const missingRequestedEntry =
    requestedEntryId !== null && !data.entries.some((entry) => entry.id === requestedEntryId);

  const openOffers = data.entries.filter((entry) => isOfferActionable(entry, nowMs));
  const activeWaiting = data.entries.filter((entry) => entry.status === 'waiting');
  const pastEntries = data.entries.filter(
    (entry) => !isOfferActionable(entry, nowMs) && entry.status !== 'waiting',
  );
  const viewerIsDemo = viewer.isDemo === true;

  return (
    <div className="space-y-10">
      <Reveal variant="rise" immediate className="space-y-3">
        <Link
          href="/account"
          className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
        >
          {labels.account.backToAccount}
        </Link>
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          {labels.account.heading}
        </h1>
        <p className="rr-prose text-base text-muted">{labels.account.intro}</p>
        {viewerIsDemo ? (
          <p className="rr-prose text-sm text-muted">{labels.demoNote}</p>
        ) : null}
      </Reveal>

      <WaitlistPageClient
        openOffers={openOffers}
        activeWaiting={activeWaiting}
        pastEntries={pastEntries}
        serverTimeIso={data.serverTimeIso}
        waitlistOfferMinutes={data.waitlistOfferMinutes}
        viewerIsDemo={viewerIsDemo}
        locale={locale}
        missingRequestedEntry={missingRequestedEntry}
      />
    </div>
  );
}
