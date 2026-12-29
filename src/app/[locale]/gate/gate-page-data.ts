import { headers } from 'next/headers';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { buildPageMetadata } from '@/i18n/metadata';
import type { Locale } from '@/i18n/routing';
import { requireActor } from '@/modules/access';
import { getViewer, type Viewer } from '@/modules/identity';

export function firstParam(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

export async function requireGatePage(): Promise<Viewer> {
  const headerList = await headers();
  const viewer = await getViewer(db(), headerList);
  const auth = await requireActor(db(), viewer, 'gate', 'admin');
  if (!auth.ok) {
    notFound();
  }
  return auth.value;
}

export async function buildGateMetadata(locale: Locale): Promise<Metadata> {
  const headerList = await headers();
  const viewer = await getViewer(db(), headerList);
  const auth = await requireActor(db(), viewer, 'gate', 'admin');
  if (!auth.ok) {
    return {
      robots: {
        index: false,
        follow: false,
      },
    };
  }
  const t = await getTranslations({ locale, namespace: 'gate' });
  return {
    ...buildPageMetadata({
      locale,
      pathname: '/gate',
      title: t('metaTitle'),
      description: t('metaDescription'),
    }),
    robots: {
      index: false,
      follow: false,
    },
  };
}
