import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { getGateRaceDayStats, listOpenGateRaceDays } from '@/modules/gate';
import { GateScannerScreen, GateShiftPicker, isInvalidGateParam } from '@/ui/gate';
import { checkInTicketAction } from './_actions/check-in-actions';
import { buildGateMetadata, firstParam, requireGatePage } from './gate-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildGateMetadata(resolved);
}

export default async function GatePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, sp, viewer] = await Promise.all([
    params,
    searchParams,
    requireGatePage(),
  ]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const slug = firstParam(sp.day).trim();
  const rawGate = firstParam(sp.gate);
  const gateName = rawGate.trim().slice(0, 64);
  const invalidGateWarning = isInvalidGateParam(sp.gate, gateName);

  if (slug && gateName) {
    const statsRes = await getGateRaceDayStats(db(), viewer, slug);
    const isOpen =
      statsRes.ok &&
      statsRes.value.gateOpen &&
      (statsRes.value.status === 'on_sale' || statsRes.value.status === 'closed');
    if (isOpen) {
      const qs = new URLSearchParams({ day: statsRes.value.slug, gate: gateName });
      const resetHref = `${localizedPath(locale, '/gate')}?${qs.toString()}`;
      return (
        <GateScannerScreen
          initialStats={statsRes.value}
          gateName={gateName}
          initialScanId={randomUUID()}
          resetHref={resetHref}
          action={checkInTicketAction}
        />
      );
    }
  }

  const openRes = await listOpenGateRaceDays(db(), viewer);
  const openDays = openRes.ok ? openRes.value : [];
  const closedWarning = Boolean(slug && gateName);

  return (
    <GateShiftPicker
      openDays={openDays}
      selectedSlug={slug}
      selectedGate={gateName}
      closedWarning={closedWarning}
      invalidGateWarning={invalidGateWarning}
      isDemo={viewer.isDemo}
    />
  );
}
