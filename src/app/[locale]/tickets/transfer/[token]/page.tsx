import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { routing } from '@/i18n/routing';
import { PageTransition } from '@/ui/page-transition';
import { TransferInviteView } from '@/ui/transfer/transfer-invite-view';
import { getCurrentViewer } from '../../../(account)/account-page-data';
import { loadTransferInvitePageData } from './transfer-page-data';

export const dynamic = 'force-dynamic';

/** Never include the invite token in title, description, or metadata. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'transfer' });
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
    referrer: 'same-origin',
  };
}

export default async function TransferInvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale, token }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const { viewer } = await getCurrentViewer();
  const data = await loadTransferInvitePageData(token, viewer);
  const switchFailed = query.switchError === '1';

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1040px,100%-36px)] py-8 min-[900px]:w-[min(1040px,100%-48px)] min-[900px]:py-12">
        <TransferInviteView data={data} locale={locale} switchFailed={switchFailed} />
      </div>
    </PageTransition>
  );
}
