import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { CheckoutForm } from '@/ui/checkout/checkout-form';
import { PageTransition } from '@/ui/page-transition';
import { buildSignInRedirect } from '../../(account)/_actions/next-target';
import { getCurrentViewer } from '../../(account)/account-page-data';
import { loadCheckoutPageData } from './checkout-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'checkout' });
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
  };
}

export default async function CheckoutPage({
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
        localizedPath(locale, `/checkout/${code}`),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const data = await loadCheckoutPageData(viewer.id, code);
  if (!data) {
    notFound();
  }

  if (data.order.status !== 'pending') {
    redirect(localizedPath(locale, `/orders/${data.order.code}`));
  }

  const t = await getTranslations({ locale, namespace: 'checkout' });

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-8 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-12">
        <header className="border-b border-rule pb-6">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center rounded-[4px] border border-ink bg-surface px-2.5 py-1 text-sm font-medium text-ink">
              {t('demoBannerTitle')}
            </span>
            <p className="text-base font-medium text-ink">{t('demoBannerBody')}</p>
          </div>
          <h1
            tabIndex={-1}
            className="mt-4 text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink"
          >
            {t('heading')}
          </h1>
          <p className="mt-2 max-w-[65ch] text-base text-muted">{t('intro')}</p>
        </header>

        <CheckoutForm data={data} locale={locale} />
      </div>
    </PageTransition>
  );
}
