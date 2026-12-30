import { eq } from 'drizzle-orm';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { venues } from '@/db/schema';
import { buildPageMetadata } from '@/i18n/metadata';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { findWaitlistBlockedStands, getLimits } from '@/modules/booking';
import { getViewer } from '@/modules/identity';
import {
  getPackageDetail,
  getPackageStandSeats,
  type PackageReservedStandCode,
} from '@/modules/packages';
import { PageTransition } from '@/ui/page-transition';
import { PackageBookingWorkspace } from '@/ui/packages/package-booking-workspace';
import { PackageDaysList } from '@/ui/packages/package-days-list';
import {
  formatDiscountPercent,
  localizedPackageDescription,
  localizedPackageName,
} from '@/ui/packages/package-format';
import { PackageQueueNotice } from '@/ui/packages/package-queue-notice';
import { PackageStandPicker } from '@/ui/packages/package-stand-picker';

export const dynamic = 'force-dynamic';

const VALID_STANDS = new Set<PackageReservedStandCode>(['bend', 'main', 'finish']);

function parseStandParam(raw: string | string[] | undefined): PackageReservedStandCode | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  return val && VALID_STANDS.has(val as PackageReservedStandCode)
    ? (val as PackageReservedStandCode)
    : null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, slug } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await getViewer(db(), await headers());
  const detail = await getPackageDetail(db(), slug, { viewerIsDemo: viewer?.isDemo === true });
  if (!detail) return { robots: { index: false, follow: false } };
  const name = localizedPackageName(detail, locale);
  const t = await getTranslations({ locale, namespace: 'packages' });
  return {
    ...buildPageMetadata({
      locale,
      pathname: `/packages/${detail.slug}`,
      title: `${name} | Royal Racing`,
      description: t('metaDescription'),
    }),
    robots: { index: false, follow: false },
  };
}

export default async function PackageDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale, slug }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const database = db();
  const viewer = await getViewer(database, await headers());
  const viewerIsDemo = viewer?.isDemo === true;
  const detail = await getPackageDetail(database, slug, { viewerIsDemo });
  if (!detail) notFound();

  const [t, limits, venueRows] = await Promise.all([
    getTranslations({ locale, namespace: 'packages' }),
    getLimits(database),
    database.select({ direction: venues.direction }).from(venues).where(eq(venues.id, detail.venueId)),
  ]);
  const direction = venueRows[0]?.direction ?? 'left';
  const requestedStand = parseStandParam(query.stand);
  const stand = detail.stands.find((s) => s.code === requestedStand) ?? detail.stands[0];
  const standCode: PackageReservedStandCode | null = stand?.code ?? null;
  const queuedStands = stand
    ? await findWaitlistBlockedStands(
        database,
        detail.days.map((day) => ({ raceDayId: day.raceDayId, standId: stand.standId })),
        { actorIsDemo: viewerIsDemo },
      )
    : [];
  const seats = standCode
    ? await getPackageStandSeats(database, {
        packageId: detail.id,
        standCode,
        viewerId: viewer?.id,
        viewerIsDemo,
      })
    : [];

  const name = localizedPackageName(detail, locale);
  const description = localizedPackageDescription(detail, locale);
  const percent = formatDiscountPercent(detail.discountBps, locale);
  const viewerState = !viewer ? 'guest' : viewer.emailVerified ? 'verified' : 'unverified';
  const demoMismatch = viewer !== null && viewer.isDemo !== detail.isDemo;

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-6 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-8">
        <Link
          href="/packages"
          transitionTypes={['nav-back']}
          className="inline-flex min-h-[44px] items-center gap-1.5 text-base text-ink underline underline-offset-4 hover:bg-mist"
        >
          <span aria-hidden="true">←</span>
          <span>{t('backToBundles')}</span>
        </Link>

        <header className="mt-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            {detail.discountBps > 0 ? (
              <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-mist px-2.5 py-0.5 text-[max(16px,0.9rem)] font-semibold text-ink">
                {t('discountBadge', { percent })}
              </span>
            ) : null}
            <span className="text-base text-muted tabular-nums">
              {t('daysCount', { count: detail.days.length })}
            </span>
          </div>
          <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
            {name}
          </h1>
          {description ? (
            <p className="max-w-[65ch] text-base text-muted">{description}</p>
          ) : null}
        </header>

        <PackageDaysList detail={detail} locale={locale} />
        <PackageStandPicker
          detail={detail}
          activeStandCode={standCode}
          direction={direction}
          locale={locale}
        />

        {stand && queuedStands.length > 0 ? (
          <PackageQueueNotice detail={detail} standId={stand.standId} direction={direction} locale={locale} />
        ) : standCode ? (
          <PackageBookingWorkspace
            key={standCode}
            detail={detail}
            standCode={standCode}
            initialSeats={seats}
            direction={direction}
            holdMinutes={limits.holdMinutes}
            viewerState={viewerState}
            demoMismatch={demoMismatch}
            locale={locale}
          />
        ) : null}
      </div>
    </PageTransition>
  );
}
