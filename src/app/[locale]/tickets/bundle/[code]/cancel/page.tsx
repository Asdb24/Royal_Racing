import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { loadPrimaryRaceNames, toLocalizedRaceName } from '@/modules/invoicing';
import { getOrderView } from '@/modules/payments';
import { quotePackageOrderCancel } from '@/modules/tickets';
import { PageTransition } from '@/ui/page-transition';
import { CancelBundleView } from '@/ui/packages/cancel-bundle-view';
import { buildSignInRedirect } from '../../../../(account)/_actions/next-target';
import { getCurrentViewer } from '../../../../(account)/account-page-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'packages.cancelPage' });
  return {
    title: t('metaTitle'),
    robots: { index: false, follow: false },
  };
}

export default async function CancelBundlePage({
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
        localizedPath(locale, `/tickets/bundle/${encodeURIComponent(code)}/cancel`),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const database = db();
  const order = await getOrderView(database, { userId: viewer.id, code });
  if (!order || order.packageId === null) notFound();

  const dayIds = [...new Set([order.raceDay.id, ...order.items.map((i) => i.raceDayId)])];
  const [quoteRes, rawNames] = await Promise.all([
    quotePackageOrderCancel(database, { userId: viewer.id, orderCode: order.code }),
    loadPrimaryRaceNames(database, dayIds),
  ]);
  const fallbackVenue = {
    en: order.raceDay.venueNameEn,
    ja: order.raceDay.venueNameJa ?? order.raceDay.venueNameEn,
    vi: order.raceDay.venueNameEn,
  };
  const raceNamesByDay: Record<number, { en: string; ja: string | null }> = {};
  for (const id of dayIds) {
    const localized = toLocalizedRaceName(rawNames.get(id), fallbackVenue);
    raceNamesByDay[id] = {
      en: localized.en,
      ja: localized.ja === localized.en ? null : localized.ja,
    };
  }

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1120px,100%-36px)] py-8 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-12">
        <CancelBundleView
          order={order}
          raceNamesByDay={raceNamesByDay}
          quote={quoteRes.ok ? quoteRes.value : null}
          quoteError={quoteRes.ok ? null : quoteRes.error}
          locale={locale}
        />
      </div>
    </PageTransition>
  );
}
