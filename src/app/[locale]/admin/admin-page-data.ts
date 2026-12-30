import { sql } from 'drizzle-orm';
import { headers } from 'next/headers';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db, queryRows } from '@/db/client';
import { buildPageMetadata } from '@/i18n/metadata';
import type { Locale } from '@/i18n/routing';
import { requireActor } from '@/modules/access';
import { getViewer, type Viewer } from '@/modules/identity';

export function isDemoAdminViewer(viewer: Pick<Viewer, 'isDemo'>): boolean {
  return viewer.isDemo === true;
}

export async function hasActiveRealOrdersForRaceDay(raceDayId: number): Promise<boolean> {
  const [row] = await queryRows<{ c: number }>(
    db(),
    sql`SELECT count(*)::int AS c FROM orders WHERE race_day_id = ${raceDayId} AND is_demo = false AND status IN ('pending', 'paid', 'partially_refunded')`,
  );
  return Number(row?.c ?? 0) > 0;
}

export function firstParam(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

export function parsePageParam(raw: string): number {
  const num = Number.parseInt(raw, 10);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

export async function requireAdminPage(): Promise<Viewer> {
  const headerList = await headers();
  const viewer = await getViewer(db(), headerList);
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) {
    notFound();
  }
  return auth.value;
}

export async function buildAdminMetadata(
  locale: Locale,
  pathname: string,
  namespace:
    | 'admin.overview'
    | 'admin.settings'
    | 'admin.users'
    | 'admin.audit'
    | 'admin.raceDays'
    | 'admin.raceDayDetail'
    | 'admin.orders'
    | 'admin.orderDetail'
    | 'admin.cancelRaceDay'
    | 'admin.recovery'
    | 'admin.content.venuesPage'
    | 'admin.content.venuesNew'
    | 'admin.content.venuesEdit'
    | 'admin.content.eventsNew'
    | 'admin.content.eventsEdit'
    | 'admin.content.horsesPage'
    | 'admin.content.horsesNew'
    | 'admin.content.horsesEdit'
    | 'admin.content.jockeysPage'
    | 'admin.content.jockeysNew'
    | 'admin.content.jockeysEdit'
    | 'admin.import',
  opts?: { title?: string; description?: string },
): Promise<Metadata> {
  const headerList = await headers();
  const viewer = await getViewer(db(), headerList);
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) {
    return {
      robots: {
        index: false,
        follow: false,
      },
    };
  }
  const t = await getTranslations({ locale, namespace });
  return {
    ...buildPageMetadata({
      locale,
      pathname,
      title: opts?.title ?? t('metaTitle'),
      description: opts?.description ?? t('metaDescription'),
    }),
    robots: {
      index: false,
      follow: false,
    },
  };
}
