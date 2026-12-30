import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { DemoResetNotice } from '@/ui/demo';
import { PageTransition } from '@/ui/page-transition';
import { SimulatorGateway } from '@/ui/pay/simulator-gateway';
import { buildSignInRedirect } from '../../../(account)/_actions/next-target';
import { getCurrentViewer } from '../../../(account)/account-page-data';
import { shouldShowDemoResetNotice } from '../../../demo/should-show-reset-notice';
import { loadSimulatorSession } from './simulator-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; ref: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'orders.simulator' });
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

export default async function SimulatorPage({
  params,
}: {
  params: Promise<{ locale: string; ref: string }>;
}) {
  const { locale: rawLocale, ref } = await params;
  const decodedRef = safeDecodeParam(ref);
  if (!decodedRef) {
    notFound();
  }
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const { viewer, hadCookie } = await getCurrentViewer();
  if (!viewer) {
    redirect(
      buildSignInRedirect(
        locale,
        localizedPath(locale, `/pay/simulator/${encodeURIComponent(decodedRef)}`),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const session = await loadSimulatorSession(viewer.id, decodedRef);
  if (!session) {
    if (await shouldShowDemoResetNotice(viewer, 'simulator', decodedRef)) {
      return (
        <PageTransition>
          <DemoResetNotice locale={locale} />
        </PageTransition>
      );
    }
    notFound();
  }

  return (
    <PageTransition>
      <SimulatorGateway session={session} locale={locale} />
    </PageTransition>
  );
}
