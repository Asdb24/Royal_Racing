import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { routing } from '@/i18n/routing';
import { verifyInvoiceByToken } from '@/modules/invoicing';
import { InvoiceVerifyCard } from '@/ui/invoices/invoice-verify-card';
import { PageTransition } from '@/ui/page-transition';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'invoices.verify' });
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
  };
}

function safeDecodeParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export default async function InvoiceVerifyPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale: rawLocale, token } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const decodedToken = safeDecodeParam(token);
  if (!decodedToken) {
    notFound();
  }
  const record = await verifyInvoiceByToken(db(), {
    token: decodedToken,
    secret: env().TICKET_SECRET,
  });

  if (!record) {
    notFound();
  }

  return (
    <PageTransition>
      <div className="mx-auto w-[min(680px,100%-36px)] py-12 min-[900px]:py-20">
        <InvoiceVerifyCard record={record} locale={locale} />
      </div>
    </PageTransition>
  );
}
