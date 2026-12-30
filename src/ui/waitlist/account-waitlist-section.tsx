import { db } from '@/db/client';
import type { Locale } from '@/i18n/routing';
import { loadUserWaitlistDetails } from '@/app/[locale]/(account)/account/waitlist/waitlist-data';
import { AccountWaitlistClient } from './account-waitlist-client';
import { isOfferActionable } from './format-waitlist';

export interface AccountWaitlistSectionProps {
  userId: string;
  viewerIsDemo: boolean;
  locale: Locale;
}

export async function AccountWaitlistSection({
  userId,
  viewerIsDemo,
  locale,
}: AccountWaitlistSectionProps) {
  const data = await loadUserWaitlistDetails(db(), userId, locale);
  const nowMs = Date.parse(data.serverTimeIso);
  const openOffers = data.entries.filter((entry) => isOfferActionable(entry, nowMs));
  const activeWaiting = data.entries.filter((entry) => entry.status === 'waiting');

  return (
    <AccountWaitlistClient
      openOffers={openOffers}
      activeWaiting={activeWaiting}
      serverTimeIso={data.serverTimeIso}
      waitlistOfferMinutes={data.waitlistOfferMinutes}
      viewerIsDemo={viewerIsDemo}
      locale={locale}
    />
  );
}
