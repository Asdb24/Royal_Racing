import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { routing } from '@/i18n/routing';
import { previewAlertByToken } from '@/modules/alerts';
import { UnsubscribeView } from '@/ui/alerts/unsubscribe-view';
import { PageTransition } from '@/ui/page-transition';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'alerts.unsubscribe' });
  // Never include the unsubscribe token in page metadata or title.
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
  };
}

export default async function AlertUnsubscribePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const rawToken = query.token;
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';

  // Read-only preview on GET: never delete on GET (SafeLinks / prefetch safe).
  const previewRes = token
    ? await previewAlertByToken(db(), token, env().AUTH_SECRET)
    : null;
  const preview = previewRes && previewRes.ok ? previewRes.value : null;

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1120px,100%-36px)] py-10 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-14">
        <UnsubscribeView token={token} preview={preview} locale={locale} />
      </div>
    </PageTransition>
  );
}
